use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::body::Bytes;
use matchit::Router;
use percent_encoding::percent_decode_str;
use rib_core::render::{Components, Template};
use serde::Deserialize;
use serde_json::{Map, Value};

type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Config {
    title: String,
    lang: String,
    description: String,
    browser_navigation: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            title: "Ribbath".into(),
            lang: "en".into(),
            description: String::new(),
            browser_navigation: false,
        }
    }
}

struct Page {
    path: String,
    template: Template,
    data: Map<String, Value>,
    dynamic: bool,
}

pub(crate) struct Asset {
    pub body: Bytes,
    pub content_type: &'static str,
    pub etag: String,
    pub gzip: Option<(Bytes, String)>,
}

type Loader = dyn Fn(&Map<String, Value>, &Map<String, Value>) -> Map<String, Value> + Send + Sync;

pub struct Project {
    config: Config,
    base: String,
    components: Components,
    layout: Option<Template>,
    not_found: Option<Page>,
    pages: Vec<Page>,
    routes: Router<usize>,
    loaders: BTreeMap<usize, Arc<Loader>>,
    pub(crate) assets: BTreeMap<String, Asset>,
}

impl Project {
    pub fn open(root: impl AsRef<Path>, base: &str) -> Result<Self> {
        let root = root.as_ref();
        let base = normalize_base(base)?;
        let settings = root.join("rib.toml");
        let config = optional_text(&settings)?.map_or_else(
            || Ok(Config::default()),
            |source| toml::from_str(&source).map_err(|e| format!("{}: {e}", settings.display())),
        )?;
        let mut components = Components::new();
        for path in files(&project_directory(root, "components", "bilesenler")?)? {
            if extension(&path) != "rib" {
                continue;
            }
            let name = path
                .file_stem()
                .and_then(|name| name.to_str())
                .ok_or_else(|| format!("Invalid component name: {}", path.display()))?;
            if !name.as_bytes().first().is_some_and(u8::is_ascii_uppercase)
                || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                return Err(format!(
                    "{}: components need a PascalCase file name",
                    path.display()
                ));
            }
            if components
                .insert(name.into(), template(root, &path)?)
                .is_some()
            {
                return Err(format!("Duplicate component {name}"));
            }
        }
        validate_components(&components)?;

        let page_dir = project_directory(root, "pages", "sayfalar")?;
        let mut router = Router::new();
        let mut pages = Vec::new();
        let mut layout = None;
        let mut not_found = None;
        for path in files(&page_dir)? {
            if extension(&path) != "rib" {
                continue;
            }
            let relative = path.strip_prefix(&page_dir).map_err(|e| e.to_string())?;
            if relative == Path::new("_layout.rib") || relative == Path::new("_duzen.rib") {
                if layout.is_some() {
                    return Err(format!(
                        "{}: an application has one root layout",
                        path.display()
                    ));
                }
                layout = Some(template(root, &path)?);
                continue;
            }
            if relative
                .components()
                .any(|c| c.as_os_str().to_string_lossy().starts_with('_'))
            {
                continue;
            }
            let page_template = template(root, &path)?;
            let data = optional_text(&path.with_extension("json"))?.map_or_else(
                || Ok(Map::new()),
                |source| {
                    serde_json::from_str(&source).map_err(|error| {
                        format!("{}: {error}", path.with_extension("json").display())
                    })
                },
            )?;
            if relative == Path::new("404.rib") {
                not_found = Some(Page {
                    path: String::new(),
                    template: page_template,
                    data,
                    dynamic: false,
                });
                continue;
            }
            let (route, dynamic) = route_for(relative)?;
            router
                .insert(&route, pages.len())
                .map_err(|e| format!("{} ({route}): {e}", path.display()))?;
            pages.push(Page {
                path: route,
                template: page_template,
                data,
                dynamic,
            });
        }
        if pages.is_empty() {
            return Err(format!("No routes in {}", page_dir.display()));
        }

        let templates = components
            .values()
            .chain(layout.iter())
            .chain(not_found.iter().map(|page| &page.template))
            .chain(pages.iter().map(|page| &page.template));
        let mut scoped = String::new();
        let mut needs_browser = config.browser_navigation;
        let mut needs_motion = false;
        for template in templates {
            needs_browser |= template.needs_browser;
            needs_motion |= template.needs_motion;
            for name in &template.references {
                if !components.contains_key(name) {
                    return Err(format!("Unknown component <{name}>"));
                }
            }
            if !template.css.is_empty() {
                scoped.push_str(&template.css);
                scoped.push('\n');
            }
        }

        let mut assets = BTreeMap::new();
        let public = project_directory(root, "public", "genel")?;
        for file in files(&public)? {
            let url = format!(
                "/{}",
                relative_url(file.strip_prefix(&public).map_err(|e| e.to_string())?)?
            );
            if url.starts_with("/_rib/") || url.starts_with("/api/") {
                return Err(format!("{} uses a reserved prefix", file.display()));
            }
            if router
                .at(&url)
                .is_ok_and(|matched| !pages[*matched.value].dynamic)
            {
                return Err(format!("{} collides with page {url}", file.display()));
            }
            assets.insert(
                url,
                asset(
                    fs::read(&file)
                        .map_err(|e| format!("{}: {e}", file.display()))?
                        .into(),
                    mime(&file),
                ),
            );
        }
        if !scoped.is_empty() {
            assets.insert(
                "/_rib/scoped.css".into(),
                asset(scoped.into(), "text/css; charset=utf-8"),
            );
        }
        if needs_browser {
            let bundle = if config.browser_navigation {
                NAVIGATION_BUNDLE
            } else if needs_motion {
                MOTION_BUNDLE
            } else {
                STATE_BUNDLE
            };
            let module = "text/javascript; charset=utf-8";
            for (path, source, content_type) in [
                ("/_rib/browser.js", BROWSER_BOOTSTRAP, module),
                ("/_rib/rib_browser.js", bundle.0, module),
                ("/_rib/rib_browser_bg.wasm", bundle.1, "application/wasm"),
            ] {
                let mut browser_asset = asset(Bytes::from_static(source), content_type);
                if source.len() >= 1024 {
                    browser_asset.gzip = Some(compress_asset(source)?);
                }
                assets.insert(path.into(), browser_asset);
            }
        }

        Ok(Self {
            config,
            base,
            components,
            layout,
            not_found,
            pages,
            routes: router,
            loaders: BTreeMap::new(),
            assets,
        })
    }

    /// Add request-time native data to a generated route, such as `/blog/{id}`.
    pub fn with_loader<F>(mut self, path: &str, loader: F) -> Result<Self>
    where
        F: Fn(&Map<String, Value>, &Map<String, Value>) -> Map<String, Value>
            + Send
            + Sync
            + 'static,
    {
        let index = self
            .pages
            .iter()
            .position(|page| page.path == path)
            .ok_or_else(|| format!("No route {path}"))?;
        self.loaders.insert(index, Arc::new(loader));
        Ok(self)
    }

    pub fn base(&self) -> &str {
        &self.base
    }
    pub fn route_count(&self) -> usize {
        self.pages.len()
    }

    pub(crate) fn strip_base<'a>(&self, path: &'a str) -> Option<&'a str> {
        if self.base.is_empty() {
            return Some(path);
        }
        match path.strip_prefix(&self.base) {
            Some("") => Some("/"),
            Some(rest) if rest.starts_with('/') => Some(rest),
            _ => None,
        }
    }

    pub fn render(&self, path: &str, query: Map<String, Value>) -> (u16, String) {
        self.render_with(path, query, false)
    }

    fn render_with(
        &self,
        path: &str,
        query: Map<String, Value>,
        static_build: bool,
    ) -> (u16, String) {
        let path = if path == "/" {
            path
        } else {
            path.trim_end_matches('/')
        };
        if let Ok(matched) = self.routes.at(path) {
            let params = matched
                .params
                .iter()
                .map(|(key, raw)| {
                    (
                        key.to_owned(),
                        Value::String(percent_decode_str(raw).decode_utf8_lossy().into_owned()),
                    )
                })
                .collect();
            let index = *matched.value;
            let mut data = self.pages[index].data.clone();
            if let Some(loader) = self.loaders.get(&index) {
                data.extend(loader(&params, &query));
            }
            data.insert("static_build".into(), static_build.into());
            return (
                200,
                self.document(Some(&self.pages[index]), data, path, params, query),
            );
        }
        let mut data = self
            .not_found
            .as_ref()
            .map(|page| page.data.clone())
            .unwrap_or_default();
        data.insert("static_build".into(), static_build.into());
        (
            404,
            self.document(self.not_found.as_ref(), data, path, Map::new(), query),
        )
    }

    fn document(
        &self,
        page: Option<&Page>,
        mut data: Map<String, Value>,
        path: &str,
        params: Map<String, Value>,
        query: Map<String, Value>,
    ) -> String {
        data.entry("title")
            .or_insert_with(|| self.config.title.clone().into());
        data.entry("description")
            .or_insert_with(|| self.config.description.clone().into());
        data.insert("lang".into(), self.config.lang.clone().into());
        data.insert("path".into(), path.into());
        data.insert("params".into(), params.into());
        data.insert("query".into(), query.into());
        data.insert(
            "has_scoped_css".into(),
            self.assets.contains_key("/_rib/scoped.css").into(),
        );
        let context = Value::Object(data);
        let mut body = String::with_capacity(1024);
        let mut has_islands = if let Some(page) = page {
            page.template
                .render_tracked(&context, &self.components, &self.base, None, &mut body)
        } else {
            body.push_str("<main><h1>Page not found</h1></main>");
            false
        };
        let mut document = String::with_capacity(body.len() + 512);
        document.push_str("<!doctype html>\n");
        if let Some(layout) = &self.layout {
            has_islands |= layout.render_tracked(
                &context,
                &self.components,
                &self.base,
                Some(&body),
                &mut document,
            );
        } else {
            // A project with an explicit layout owns its document head.
            let head = default_layout();
            has_islands |= head.render_tracked(
                &context,
                &self.components,
                &self.base,
                Some(&body),
                &mut document,
            );
        }
        if self.config.browser_navigation
            || (self.assets.contains_key("/_rib/browser.js") && has_islands)
        {
            let navigation = if self.config.browser_navigation {
                format!(" data-rib-navigation=\"{}\"", self.base)
            } else {
                String::new()
            };
            let script = format!(
                "<script type=\"module\" src=\"{}/_rib/browser.js\"{navigation}></script>",
                self.base
            );
            if let Some(end) = document.rfind("</body>") {
                document.insert_str(end, &script);
            } else {
                document.push_str(&script);
            }
        }
        document
    }

    /// Write a complete static snapshot. An existing export can be replaced.
    /// Unmanaged directories are rejected so project or user files stay safe.
    pub fn build(&self, output: impl AsRef<Path>) -> Result<usize> {
        let output = output.as_ref();
        let parent = output
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
        check_export_target(output)?;
        let stage = tempfile::Builder::new()
            .prefix(".rib-export-")
            .tempdir_in(parent)
            .map_err(|e| e.to_string())?;
        let mut generated = BTreeSet::new();
        let mut count = 0;
        for (index, page) in self.pages.iter().enumerate() {
            if page.dynamic || self.loaders.contains_key(&index) {
                continue;
            }
            let (_, html) = self.render_with(&page.path, Map::new(), true);
            let slug = page.path.trim_start_matches('/');
            let file = if slug.is_empty() {
                "index.html".into()
            } else {
                format!("{slug}/index.html")
            };
            write_export(stage.path(), &file, html.as_bytes(), &mut generated)?;
            count += 1;
        }
        let (_, fallback) = self.render_not_found(true);
        write_export(
            stage.path(),
            "404.html",
            fallback.as_bytes(),
            &mut generated,
        )?;
        for (path, asset) in &self.assets {
            write_export(
                stage.path(),
                path.trim_start_matches('/'),
                &asset.body,
                &mut generated,
            )?;
        }
        fs::write(stage.path().join(".ribbath-export"), "ribbath-native-v1\n")
            .map_err(|e| e.to_string())?;
        replace_export(stage.path(), output, parent)?;
        Ok(count)
    }

    fn render_not_found(&self, static_build: bool) -> (u16, String) {
        let mut data = self
            .not_found
            .as_ref()
            .map(|page| page.data.clone())
            .unwrap_or_default();
        data.insert("static_build".into(), static_build.into());
        (
            404,
            self.document(
                self.not_found.as_ref(),
                data,
                "/404",
                Map::new(),
                Map::new(),
            ),
        )
    }
}

fn normalize_base(value: &str) -> Result<String> {
    let path = value.trim_end_matches('/');
    if path.is_empty() {
        return Ok(String::new());
    }
    if path.starts_with('/') && path[1..].split('/').all(valid_segment) {
        Ok(path.into())
    } else {
        Err("Base path must be an absolute URL prefix such as /ribbath".into())
    }
}

fn project_directory(root: &Path, canonical: &str, legacy: &str) -> Result<PathBuf> {
    let main = root.join(canonical);
    let old = root.join(legacy);
    match (main.exists(), old.exists()) {
        (true, true) => Err(format!(
            "{}: choose either {canonical}/ or {legacy}/",
            root.display()
        )),
        (false, true) => Ok(old),
        _ => Ok(main),
    }
}

fn valid_segment(value: &str) -> bool {
    !value.is_empty()
        && !matches!(value, "." | "..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

fn route_for(file: &Path) -> Result<(String, bool)> {
    let bare = file.with_extension("");
    let relative = relative_url(&bare)?;
    let mut parts: Vec<_> = relative.split('/').collect();
    if parts.last() == Some(&"index") {
        parts.pop();
    }
    let mut dynamic = false;
    let mut route = String::new();
    let mut params = BTreeSet::new();
    for part in parts {
        route.push('/');
        if let Some(inner) = part.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            let key = inner.strip_prefix("...").unwrap_or(inner);
            if key.is_empty()
                || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                || !params.insert(key)
            {
                return Err(format!(
                    "{}: invalid or repeated parameter {key}",
                    file.display()
                ));
            }
            dynamic = true;
            route.push('{');
            if key != inner {
                route.push('*');
            }
            route.push_str(key);
            route.push('}');
        } else if valid_segment(part) {
            route.push_str(part);
        } else {
            return Err(format!("{}: invalid route segment {part}", file.display()));
        }
    }
    if route.is_empty() {
        route.push('/');
    }
    if route.starts_with("/_rib/") || route.starts_with("/api/") {
        return Err(format!("{route} uses a reserved prefix"));
    }
    Ok((route, dynamic))
}

fn relative_url(path: &Path) -> Result<String> {
    path.components()
        .map(|part| match part {
            Component::Normal(value) => value
                .to_str()
                .map(str::to_owned)
                .ok_or_else(|| format!("Invalid UTF-8 path: {}", path.display())),
            _ => Err(format!(
                "Expected project-relative path: {}",
                path.display()
            )),
        })
        .collect::<Result<Vec<_>>>()
        .map(|parts| parts.join("/"))
}

fn files(root: &Path) -> Result<Vec<PathBuf>> {
    fn walk(root: &Path, all: &mut Vec<PathBuf>) -> Result<()> {
        let entries = match fs::read_dir(root) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(format!("{}: {e}", root.display())),
        };
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            if kind.is_dir() {
                walk(&entry.path(), all)?;
            } else if kind.is_file() {
                all.push(entry.path());
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(root, &mut out)?;
    out.sort();
    Ok(out)
}

fn optional_text(file: &Path) -> Result<Option<String>> {
    match fs::read_to_string(file) {
        Ok(source) => Ok(Some(source)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", file.display())),
    }
}

fn template(root: &Path, file: &Path) -> Result<Template> {
    let relative = relative_url(file.strip_prefix(root).map_err(|e| e.to_string())?)?;
    let source = fs::read_to_string(file).map_err(|e| format!("{}: {e}", file.display()))?;
    Template::compile(&relative, &source)
}

fn validate_components(components: &Components) -> Result<()> {
    fn visit<'a>(
        name: &'a str,
        components: &'a Components,
        active: &mut BTreeSet<&'a str>,
        visited: &mut BTreeSet<&'a str>,
    ) -> Result<()> {
        if visited.contains(name) {
            return Ok(());
        }
        if !active.insert(name) {
            return Err(format!("Component cycle at <{name}>"));
        }
        let template = components
            .get(name)
            .ok_or_else(|| format!("Unknown component <{name}>"))?;
        for child in &template.references {
            visit(child, components, active, visited)?;
        }
        active.remove(name);
        visited.insert(name);
        Ok(())
    }
    let mut active = BTreeSet::new();
    let mut visited = BTreeSet::new();
    for name in components.keys() {
        visit(name, components, &mut active, &mut visited)?;
    }
    Ok(())
}

fn default_layout() -> &'static Template {
    static LAYOUT: std::sync::OnceLock<Template> = std::sync::OnceLock::new();
    LAYOUT.get_or_init(|| Template::compile("default-layout.rib", "<html lang={lang}><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{title}</title>{#if has_scoped_css}<link rel=\"stylesheet\" href=\"/_rib/scoped.css\">{/if}</head><body><slot /></body></html>").expect("valid internal layout"))
}

fn extension(file: &Path) -> &str {
    file.extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
}

fn mime(file: &Path) -> &'static str {
    match extension(file).to_ascii_lowercase().as_str() {
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        "json" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "xml" => "application/xml",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

const BROWSER_BOOTSTRAP: &[u8] = b"import init from './rib_browser.js';\nvoid init().catch(error => console.error('Ribbath browser startup failed:', error));\n";
const STATE_BUNDLE: (&[u8], &[u8]) = (
    include_bytes!("../browser-dist/state/rib_browser.js"),
    include_bytes!("../browser-dist/state/rib_browser_bg.wasm"),
);
const MOTION_BUNDLE: (&[u8], &[u8]) = (
    include_bytes!("../browser-dist/motion/rib_browser.js"),
    include_bytes!("../browser-dist/motion/rib_browser_bg.wasm"),
);
const NAVIGATION_BUNDLE: (&[u8], &[u8]) = (
    include_bytes!("../browser-dist/navigation/rib_browser.js"),
    include_bytes!("../browser-dist/navigation/rib_browser_bg.wasm"),
);

fn etag(contents: &[u8]) -> String {
    // Use fixed 64-bit FNV-1a so ETags stay identical across builds and restarts.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &byte in contents {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("\"{hash:016x}\"")
}

fn asset(body: Bytes, content_type: &'static str) -> Asset {
    Asset {
        etag: etag(&body),
        body,
        content_type,
        gzip: None,
    }
}

fn compress_asset(source: &[u8]) -> Result<(Bytes, String)> {
    use std::io::Write;
    let mut gzip = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    gzip.write_all(source).map_err(|error| error.to_string())?;
    let gzip = gzip.finish().map_err(|error| error.to_string())?;
    let tag = etag(&gzip);
    Ok((gzip.into(), tag))
}

fn write_export(
    root: &Path,
    name: &str,
    data: &[u8],
    generated: &mut BTreeSet<String>,
) -> Result<()> {
    if !generated.insert(name.into()) || name == ".ribbath-export" {
        return Err(format!("Duplicate static output: {name}"));
    }
    if !Path::new(name)
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(format!("Unsafe output path: {name}"));
    }
    let file = root.join(name);
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    fs::write(&file, data).map_err(|e| format!("{}: {e}", file.display()))
}

fn check_export_target(output: &Path) -> Result<()> {
    if !output.file_name().is_some_and(|name| !name.is_empty()) {
        return Err("Export needs a named destination directory".into());
    }
    if let Ok(metadata) = fs::symlink_metadata(output) {
        if !metadata.file_type().is_dir()
            || fs::read_to_string(output.join(".ribbath-export"))
                .as_deref()
                .ok()
                != Some("ribbath-native-v1\n")
        {
            return Err(format!(
                "{} already exists. Choose a separate output directory.",
                output.display()
            ));
        }
    }
    Ok(())
}

fn replace_export(stage: &Path, output: &Path, parent: &Path) -> Result<()> {
    check_export_target(output)?;
    let backup = tempfile::Builder::new()
        .prefix(".rib-backup-")
        .tempdir_in(parent)
        .map_err(|e| e.to_string())?;
    let saved = backup.path().join("previous");
    if output.exists() {
        move_directory(output, &saved)?;
    }
    if let Err(error) = move_directory(stage, output) {
        if saved.exists() {
            if let Err(restore) = move_directory(&saved, output) {
                let recovery = backup.keep();
                return Err(format!(
                    "{error}; restore failed: {restore}. Previous export saved at {}",
                    recovery.display()
                ));
            }
        }
        return Err(format!("{}: {error}", output.display()));
    }
    Ok(())
}

/// Move a directory, falling back to copy-and-remove. Windows sync clients
/// (OneDrive, antivirus) commonly hold directory handles and make rename fail
/// with access denied even when plain file writes succeed.
fn move_directory(from: &Path, to: &Path) -> Result<()> {
    if let Err(error) = fs::rename(from, to) {
        if !matches!(error.raw_os_error(), Some(5) | Some(32)) {
            return Err(format!("{}: {error}", from.display()));
        }
        copy_tree(from, to).map_err(|e| format!("{}: {e}", from.display()))?;
        fs::remove_dir_all(from).map_err(|e| format!("{}: {e}", from.display()))?;
    }
    Ok(())
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    fs::create_dir_all(to).map_err(|e| format!("{}: {e}", to.display()))?;
    for entry in fs::read_dir(from).map_err(|e| format!("{}: {e}", from.display()))? {
        let entry = entry.map_err(|e| format!("{}: {e}", from.display()))?;
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        let target = to.join(entry.file_name());
        if file_type.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else if file_type.is_symlink() {
            #[cfg(unix)]
            {
                let link = fs::read_link(entry.path()).map_err(|e| e.to_string())?;
                std::os::unix::fs::symlink(&link, &target).map_err(|e| e.to_string())?;
            }
            #[cfg(not(unix))]
            {
                fs::copy(entry.path(), &target).map_err(|e| format!("{}: {e}", target.display()))?;
            }
        } else {
            fs::copy(entry.path(), &target).map_err(|e| format!("{}: {e}", target.display()))?;
        }
    }
    Ok(())
}
