use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs;
use std::future::Future;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use bytes::Bytes;
use http::header::{self, HeaderValue};
use http::{HeaderMap, Method, Response, StatusCode};
use matchit::Router;
use percent_encoding::percent_decode_str;
use rib_core::render::{Components, RenderMode, SuspenseSlot, Template};
use serde::Deserialize;
use serde_json::{Map, Value};
use tokio::sync::mpsc;
use tokio::task::JoinSet;

use crate::runtime::{AsyncLoaderFn, DeferredFuture, PageResponse, RequestContext, RibBody, RibError, StateMap};

type Result<T> = std::result::Result<T, String>;

const STREAM_SWAPPER: &str = r#"<script>function $R(i){var t=document.getElementById("rc-"+i),p=document.getElementById("rp-"+i);if(t&&p){p.replaceWith(t.content);t.remove()}}</script>"#;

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
    async_loaders: BTreeMap<usize, Arc<AsyncLoaderFn>>,
    layout_loader: Option<Arc<AsyncLoaderFn>>,
    actions: BTreeMap<usize, Arc<AsyncLoaderFn>>,
    state: Arc<StateMap>,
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
            if !matches!(extension(&path), "rib" | "md") {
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
            if relative == Path::new("404.rib") || relative == Path::new("404.md") {
                if not_found.is_some() {
                    return Err(format!("{}: duplicate 404 page", path.display()));
                }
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
            async_loaders: BTreeMap::new(),
            layout_loader: None,
            actions: BTreeMap::new(),
            state: Arc::new(StateMap::default()),
            assets,
        })
    }

    /// Attach typed shared application state (e.g. a database pool or HTTP client)
    /// accessible inside async loaders and actions via `ctx.state::<T>()`.
    pub fn with_state<T: Send + Sync + 'static>(mut self, value: T) -> Self {
        Arc::make_mut(&mut self.state).insert(value);
        self
    }

    /// Add a synchronous request-time data loader to a route (kept for compatibility).
    pub fn with_loader<F>(mut self, path: &str, loader: F) -> Result<Self>
    where
        F: Fn(&Map<String, Value>, &Map<String, Value>) -> Map<String, Value>
            + Send
            + Sync
            + 'static,
    {
        let index = self.route_index(path)?;
        self.loaders.insert(index, Arc::new(loader));
        Ok(self)
    }

    /// Add an async request-time data loader to a route, such as `/blog/{id}`.
    /// Runs concurrently with the layout loader via `tokio::try_join!`, and may
    /// return deferred futures for Out-of-Order Streaming SSR, custom headers,
    /// cookies, redirects, or `RibError::NotFound`.
    pub fn with_async_loader<F, Fut>(mut self, path: &str, loader: F) -> Result<Self>
    where
        F: Fn(RequestContext) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = std::result::Result<PageResponse, RibError>> + Send + 'static,
    {
        let index = self.route_index(path)?;
        self.async_loaders
            .insert(index, Arc::new(move |ctx| Box::pin(loader(ctx))));
        Ok(self)
    }

    /// Register an async root layout loader that runs in parallel with every matched
    /// route's async loader (eliminating layout-to-page data waterfalls).
    pub fn with_layout_loader<F, Fut>(mut self, loader: F) -> Self
    where
        F: Fn(RequestContext) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = std::result::Result<PageResponse, RibError>> + Send + 'static,
    {
        self.layout_loader = Some(Arc::new(move |ctx| Box::pin(loader(ctx))));
        self
    }

    /// Register an async `POST` server action for progressive-enhancement forms
    /// with built-in CSRF `Origin` checking, `422` validation re-rendering, and
    /// `303` Post-Redirect-Get support.
    pub fn with_action<F, Fut>(mut self, path: &str, action: F) -> Result<Self>
    where
        F: Fn(RequestContext) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = std::result::Result<PageResponse, RibError>> + Send + 'static,
    {
        let index = self.route_index(path)?;
        self.actions
            .insert(index, Arc::new(move |ctx| Box::pin(action(ctx))));
        Ok(self)
    }

    fn route_index(&self, path: &str) -> Result<usize> {
        self.pages
            .iter()
            .position(|page| page.path == path)
            .ok_or_else(|| format!("No route {path}"))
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

    /// Execute an async HTTP page request (supporting parallel async loaders,
    /// `POST` server actions with CSRF checks, custom headers/status/redirects,
    /// and Out-of-Order Chunked Streaming SSR).
    pub async fn handle_page(
        self: &Arc<Self>,
        method: Method,
        raw_path: &str,
        query: Map<String, Value>,
        headers: HeaderMap,
        body: Bytes,
    ) -> Response<RibBody> {
        let head = method == Method::HEAD;
        let path = if raw_path == "/" {
            raw_path
        } else {
            raw_path.trim_end_matches('/')
        };

        let Ok(matched) = self.routes.at(path) else {
            if method == Method::POST {
                return method_not_allowed(false);
            }
            let (_, html) = self.render_not_found_for(path, query, false);
            return html_response(StatusCode::NOT_FOUND, html, HeaderMap::new(), head);
        };

        let params: Map<String, Value> = matched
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

        let ctx = RequestContext::new(
            method.clone(),
            path.to_owned(),
            params.clone(),
            query.clone(),
            headers.clone(),
            body,
            Arc::clone(&self.state),
        );

        // Handle POST server actions with built-in CSRF Origin verification.
        if method == Method::POST {
            let Some(action) = self.actions.get(&index) else {
                return method_not_allowed(false);
            };
            if !verify_csrf_origin(&headers) {
                return plain_response(
                    StatusCode::FORBIDDEN,
                    "Cross-site POST request rejected by CSRF origin check",
                    false,
                );
            }
            let action_res = (action)(ctx.clone()).await;
            return self
                .finalize_page(index, path, params, query, None, action_res, false)
                .await;
        }

        // Parallel async fan-out: layout loader + matched page async loader run concurrently!
        let layout_fut = async {
            match &self.layout_loader {
                Some(loader) => Some((loader)(ctx.clone()).await),
                None => None,
            }
        };
        let page_fut = async {
            match self.async_loaders.get(&index) {
                Some(loader) => Some((loader)(ctx.clone()).await),
                None => None,
            }
        };
        let (layout_out, page_out) = tokio::join!(layout_fut, page_fut);

        let layout_resp = match layout_out {
            Some(Ok(resp)) => Some(resp),
            Some(Err(err)) => return self.error_response(err, path, query, head),
            None => None,
        };
        let page_res = match page_out {
            Some(res) => res,
            None => Ok(PageResponse::empty()),
        };

        self.finalize_page(index, path, params, query, layout_resp, page_res, head)
            .await
    }

    async fn finalize_page(
        self: &Arc<Self>,
        index: usize,
        path: &str,
        params: Map<String, Value>,
        query: Map<String, Value>,
        layout_resp: Option<PageResponse>,
        page_res: std::result::Result<PageResponse, RibError>,
        head: bool,
    ) -> Response<RibBody> {
        let page_resp = match page_res {
            Ok(resp) => resp,
            Err(err) => return self.error_response(err, path, query, head),
        };

        if let Some((status, location)) = page_resp.redirect {
            return redirect_response(status, &location, page_resp.headers);
        }
        if let Some(ref layout) = layout_resp {
            if let Some((status, ref location)) = layout.redirect {
                return redirect_response(status, location, layout.headers.clone());
            }
        }

        let mut merged_headers = HeaderMap::new();
        let mut deferred: Vec<(String, DeferredFuture)> = Vec::new();
        let mut data = Map::new();

        if let Some(layout) = layout_resp {
            data.extend(layout.data);
            for (k, v) in layout.headers {
                if let Some(name) = k {
                    merged_headers.append(name, v);
                }
            }
            deferred.extend(layout.deferred);
        }

        data.extend(self.pages[index].data.clone());
        if let Some(sync_loader) = self.loaders.get(&index) {
            data.extend(sync_loader(&params, &query));
        }
        data.extend(page_resp.data);
        for (k, v) in page_resp.headers {
            if let Some(name) = k {
                merged_headers.append(name, v);
            }
        }
        deferred.extend(page_resp.deferred);
        data.insert("static_build".into(), false.into());

        let status = page_resp.status;

        // Streaming SSR path when deferred `{#await}` futures exist and method is GET.
        if !head && !deferred.is_empty() && self.pages[index].template.has_await() {
            let deferred_keys: BTreeSet<String> =
                deferred.iter().map(|(k, _)| k.clone()).collect();
            let (context, shell) =
                self.prepare_stream_context(&self.pages[index], data, path, params, query, &deferred_keys);
            let full_doc = self.wrap_layout(&context, &shell.html, shell.has_islands);

            if !shell.pending.is_empty() {
                return self.stream_response(status, merged_headers, full_doc, context, shell.pending, deferred);
            }
            return html_response(status, full_doc, merged_headers, false);
        }

        let html = self.document(Some(&self.pages[index]), data, path, params, query);
        html_response(status, html, merged_headers, head)
    }

    fn stream_response(
        self: &Arc<Self>,
        status: StatusCode,
        mut extra_headers: HeaderMap,
        full_doc: String,
        context: Value,
        pending: Vec<SuspenseSlot>,
        deferred: Vec<(String, DeferredFuture)>,
    ) -> Response<RibBody> {
        let (mut shell_head, closing_tail) = if let Some(end) = full_doc.rfind("</body>") {
            (full_doc[..end].to_owned(), full_doc[end..].to_owned())
        } else {
            (full_doc, String::new())
        };
        shell_head.push_str(STREAM_SWAPPER);

        let (tx, rx) = mpsc::unbounded_channel::<Bytes>();
        let _ = tx.send(Bytes::from(shell_head));

        let mut slots_by_key: BTreeMap<String, Vec<SuspenseSlot>> = BTreeMap::new();
        for slot in pending {
            slots_by_key.entry(slot.key.clone()).or_default().push(slot);
        }

        let project = Arc::clone(self);
        let root_data = Arc::new(context);

        tokio::spawn(async move {
            let mut join_set: JoinSet<(String, std::result::Result<Value, String>)> = JoinSet::new();
            for (key, fut) in deferred {
                if slots_by_key.contains_key(&key) {
                    join_set.spawn(async move { (key, fut.await) });
                }
            }

            loop {
                tokio::select! {
                    biased;
                    _ = tx.closed() => {
                        // Client disconnected: cancel all in-flight deferred futures immediately.
                        join_set.abort_all();
                        return;
                    }
                    next = join_set.join_next() => {
                        let Some(joined) = next else {
                            break;
                        };
                        let Ok((key, result)) = joined else {
                            continue;
                        };
                        let Some(slots) = slots_by_key.remove(&key) else {
                            continue;
                        };
                        let mut chunk = String::new();
                        for slot in &slots {
                            let (rendered, _) = Template::render_suspense_chunk(
                                slot,
                                result.as_ref().map_err(String::as_str),
                                &root_data,
                                &project.components,
                                &project.base,
                            );
                            let _ = write!(
                                chunk,
                                "<template id=\"rc-{}\">{rendered}</template><script>$R({})</script>",
                                slot.id, slot.id
                            );
                        }
                        if tx.send(Bytes::from(chunk)).is_err() {
                            join_set.abort_all();
                            return;
                        }
                    }
                }
            }

            if !closing_tail.is_empty() {
                let _ = tx.send(Bytes::from(closing_tail));
            }
        });

        let mut builder = Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
        if !extra_headers.contains_key(header::CACHE_CONTROL) {
            extra_headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-store"),
            );
        }
        if let Some(headers_mut) = builder.headers_mut() {
            for (k, v) in extra_headers {
                if let Some(name) = k {
                    headers_mut.append(name, v);
                }
            }
        }
        builder
            .body(RibBody::stream(rx))
            .expect("valid streaming response")
    }

    fn error_response(
        &self,
        err: RibError,
        path: &str,
        query: Map<String, Value>,
        head: bool,
    ) -> Response<RibBody> {
        match err {
            RibError::NotFound => {
                let (_, html) = self.render_not_found_for(path, query, false);
                html_response(StatusCode::NOT_FOUND, html, HeaderMap::new(), head)
            }
            RibError::Redirect(status, location) => {
                redirect_response(status, &location, HeaderMap::new())
            }
            RibError::Status(status, message) => plain_response(status, &message, head),
            RibError::Internal(message) => {
                plain_response(StatusCode::INTERNAL_SERVER_ERROR, &message, head)
            }
        }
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
        self.render_not_found_for(path, query, static_build)
    }

    fn render_not_found_for(
        &self,
        path: &str,
        query: Map<String, Value>,
        static_build: bool,
    ) -> (u16, String) {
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

    fn prepare_stream_context(
        &self,
        page: &Page,
        mut data: Map<String, Value>,
        path: &str,
        params: Map<String, Value>,
        query: Map<String, Value>,
        deferred_keys: &BTreeSet<String>,
    ) -> (Value, rib_core::render::StreamShell) {
        self.populate_default_context(&mut data, path, params, query);
        let context = Value::Object(data);
        let shell = page.template.render_stream_shell(
            &context,
            &self.components,
            &self.base,
            None,
            deferred_keys,
        );
        (context, shell)
    }

    fn populate_default_context(
        &self,
        data: &mut Map<String, Value>,
        path: &str,
        params: Map<String, Value>,
        query: Map<String, Value>,
    ) {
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
    }

    fn document(
        &self,
        page: Option<&Page>,
        mut data: Map<String, Value>,
        path: &str,
        params: Map<String, Value>,
        query: Map<String, Value>,
    ) -> String {
        self.populate_default_context(&mut data, path, params, query);
        let context = Value::Object(data);
        let cap = page.map_or(256, |p| p.template.min_capacity().max(256));
        let mut body = String::with_capacity(cap);
        let has_islands = if let Some(page) = page {
            page.template
                .render_tracked(&context, &self.components, &self.base, None, &mut body)
        } else {
            body.push_str("<main><h1>Page not found</h1></main>");
            false
        };
        self.wrap_layout(&context, &body, has_islands)
    }

    fn wrap_layout(&self, context: &Value, body: &str, mut has_islands: bool) -> String {
        let mut document = String::with_capacity(body.len() + 512);
        document.push_str("<!doctype html>\n");
        if let Some(layout) = &self.layout {
            has_islands |= layout.render_tracked(
                context,
                &self.components,
                &self.base,
                Some(body),
                &mut document,
            );
        } else {
            // A project with an explicit layout owns its document head.
            let head = default_layout();
            has_islands |= head.render_tracked(
                context,
                &self.components,
                &self.base,
                Some(body),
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
            if page.dynamic
                || self.loaders.contains_key(&index)
                || self.async_loaders.contains_key(&index)
                || matches!(
                    page.template.render_mode,
                    RenderMode::Dynamic | RenderMode::Stream
                )
            {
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
        self.render_not_found_for("/404", Map::new(), static_build)
    }
}

fn verify_csrf_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else {
        return true;
    };
    let Some(host) = headers.get(header::HOST).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let origin_host = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"))
        .unwrap_or(origin)
        .split('/')
        .next()
        .unwrap_or("");
    origin_host.eq_ignore_ascii_case(host)
}

fn html_response(
    status: StatusCode,
    html: String,
    mut extra_headers: HeaderMap,
    head: bool,
) -> Response<RibBody> {
    let bytes = Bytes::from(html);
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CONTENT_LENGTH, bytes.len())
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if !extra_headers.contains_key(header::CACHE_CONTROL) {
        extra_headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    if let Some(headers_mut) = builder.headers_mut() {
        for (k, v) in extra_headers {
            if let Some(name) = k {
                headers_mut.append(name, v);
            }
        }
    }
    builder
        .body(if head {
            RibBody::empty()
        } else {
            RibBody::full(bytes)
        })
        .expect("valid HTML response")
}

fn plain_response(status: StatusCode, text: &str, head: bool) -> Response<RibBody> {
    let bytes = Bytes::copy_from_slice(text.as_bytes());
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CONTENT_LENGTH, bytes.len())
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(if head {
            RibBody::empty()
        } else {
            RibBody::full(bytes)
        })
        .expect("valid plain response")
}

fn redirect_response(
    status: StatusCode,
    location: &str,
    extra_headers: HeaderMap,
) -> Response<RibBody> {
    let mut builder = Response::builder()
        .status(status)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if let Ok(val) = HeaderValue::from_str(location) {
        builder = builder.header(header::LOCATION, val);
    }
    if let Some(headers_mut) = builder.headers_mut() {
        for (k, v) in extra_headers {
            if let Some(name) = k {
                headers_mut.append(name, v);
            }
        }
    }
    builder
        .body(RibBody::empty())
        .expect("valid redirect response")
}

fn method_not_allowed(head: bool) -> Response<RibBody> {
    let mut resp = plain_response(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed", head);
    resp.headers_mut()
        .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
    resp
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
