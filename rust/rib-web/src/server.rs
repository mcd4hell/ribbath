use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{Method, Request, StatusCode, header};
use axum::response::Response;
use notify::{EventKind, RecursiveMode, Watcher};
use percent_encoding::percent_decode_str;
use serde_json::{Map, Value};

use crate::Project;

#[derive(Clone)]
enum Snapshot {
    Fixed(Arc<Project>),
    Live(Arc<RwLock<Arc<Project>>>),
}

impl Snapshot {
    fn current(&self) -> Arc<Project> {
        match self {
            Self::Fixed(project) => Arc::clone(project),
            Self::Live(snapshot) => Arc::clone(&snapshot.read().expect("project snapshot lock")),
        }
    }
}

pub fn app(project: Project) -> Router {
    router(Snapshot::Fixed(Arc::new(project)))
}

pub async fn serve(project: Project, address: SocketAddr) -> std::io::Result<()> {
    let base = project.base().to_owned();
    listen(app(project), address, &base).await
}

pub async fn dev(root: PathBuf, base: String, address: SocketAddr) -> Result<(), String> {
    let root = root
        .canonicalize()
        .map_err(|e| format!("{}: {e}", root.display()))?;
    let project = Project::open(&root, &base)?;
    let base = project.base().to_owned();
    let state = Arc::new(RwLock::new(Arc::new(project)));
    let (changes, mut updates) = tokio::sync::mpsc::channel(1);
    let watched_root = root.clone();
    let mut watcher = notify::recommended_watcher(
        move |received: notify::Result<notify::Event>| match received {
            Ok(event)
                if matches!(
                    event.kind,
                    EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
                ) =>
            {
                if event.paths.iter().any(|file| {
                    file.strip_prefix(&watched_root).is_ok_and(|relative| {
                        relative == std::path::Path::new("rib.toml")
                            || relative.components().next().is_some_and(|part| {
                                matches!(
                                    part.as_os_str().to_str(),
                                    Some(
                                        "pages"
                                            | "components"
                                            | "public"
                                            | "sayfalar"
                                            | "bilesenler"
                                            | "genel"
                                    )
                                )
                            })
                    })
                }) {
                    let _ = changes.try_send(());
                }
            }
            Err(e) => eprintln!("watch: {e}"),
            _ => (),
        },
    )
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    let snapshots = Arc::clone(&state);
    let reload_base = base.clone();
    let loader = tokio::spawn(async move {
        while updates.recv().await.is_some() {
            tokio::time::sleep(Duration::from_millis(100)).await;
            while updates.try_recv().is_ok() {}
            let location = root.clone();
            let base = reload_base.clone();
            match tokio::task::spawn_blocking(move || Project::open(location, &base)).await {
                Ok(Ok(project)) => {
                    println!("Recompiled {} routes", project.route_count());
                    *snapshots.write().expect("project snapshot lock") = Arc::new(project);
                }
                Ok(Err(e)) => eprintln!("Recompile failed: {e}"),
                Err(e) => eprintln!("Recompile task: {e}"),
            }
        }
    });
    let result = listen(router(Snapshot::Live(state)), address, &base).await;
    drop(watcher);
    loader.abort();
    result.map_err(|e| e.to_string())
}

fn router(snapshot: Snapshot) -> Router {
    Router::new().fallback(request).with_state(snapshot)
}

async fn listen(app: Router, address: SocketAddr, base: &str) -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind(address).await?;
    println!(
        "Ribbath Rust · http://{}{}",
        listener.local_addr()?,
        if base.is_empty() { "/" } else { base }
    );
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
}

async fn request(State(snapshot): State<Snapshot>, request: Request<Body>) -> Response {
    let project = snapshot.current();
    let head = request.method() == Method::HEAD;
    if !head && request.method() != Method::GET {
        let mut response = reply(
            StatusCode::METHOD_NOT_ALLOWED,
            "text/plain; charset=utf-8",
            "Method not allowed".into(),
            false,
        );
        response.headers_mut().insert(
            header::ALLOW,
            "GET, HEAD".parse().expect("valid Allow header"),
        );
        return response;
    }

    let Some(path) = project.strip_base(request.uri().path()) else {
        return reply(
            StatusCode::NOT_FOUND,
            "text/plain; charset=utf-8",
            "Not found".into(),
            head,
        );
    };
    if path == "/api/health" {
        return reply(
            StatusCode::OK,
            "application/json",
            Bytes::from_static(br#"{"status":"ok","runtime":"rust"}"#),
            head,
        );
    }
    let asset_path = percent_decode_str(path).decode_utf8();
    if let Some(asset) = asset_path.ok().and_then(|p| project.assets.get(p.as_ref())) {
        let gzip = asset
            .gzip
            .as_ref()
            .filter(|_| accepts_gzip(request.headers()));
        let (body, etag) = gzip.map_or((&asset.body, &asset.etag), |(bytes, tag)| (bytes, tag));
        let matches = request
            .headers()
            .get(header::IF_NONE_MATCH)
            .and_then(|tag| tag.to_str().ok())
            .is_some_and(|tags| {
                tags.split(',').any(|tag| {
                    let tag = tag.trim();
                    tag == "*" || tag.strip_prefix("W/").unwrap_or(tag) == etag
                })
            });
        let mut response = if matches {
            Response::builder()
                .status(StatusCode::NOT_MODIFIED)
                .body(Body::empty())
                .expect("valid 304 response")
        } else {
            reply(StatusCode::OK, asset.content_type, body.clone(), head)
        };
        let headers = response.headers_mut();
        headers.insert(header::ETAG, etag.parse().expect("generated ETag"));
        if asset.gzip.is_some() {
            headers.insert(header::VARY, "accept-encoding".parse().unwrap());
        }
        if gzip.is_some() && !matches {
            headers.insert(header::CONTENT_ENCODING, "gzip".parse().unwrap());
        }
        headers.insert(
            header::CACHE_CONTROL,
            "public, max-age=0, must-revalidate"
                .parse()
                .expect("valid cache header"),
        );
        return response;
    }

    let (status, html) = project.render(path, parse_query(request.uri().query()));
    let mut response = reply(
        StatusCode::from_u16(status).expect("renderer status"),
        "text/html; charset=utf-8",
        html.into(),
        head,
    );
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        "no-store".parse().expect("valid cache header"),
    );
    response
}

fn accepts_gzip(headers: &axum::http::HeaderMap) -> bool {
    let mut gzip = None;
    let mut wildcard = None;
    for entry in headers.get_all(header::ACCEPT_ENCODING) {
        let Ok(entry) = entry.to_str() else {
            continue;
        };
        for encoding in entry.split(',') {
            let (name, params) = encoding
                .trim()
                .split_once(';')
                .unwrap_or((encoding.trim(), ""));
            let quality = params
                .split(';')
                .find_map(|param| {
                    let (key, value) = param.trim().split_once('=')?;
                    key.trim()
                        .eq_ignore_ascii_case("q")
                        .then(|| value.trim().parse::<f32>().unwrap_or(0.0))
                })
                .unwrap_or(1.0);
            let accepted = quality > 0.0 && quality <= 1.0;
            if name.trim().eq_ignore_ascii_case("gzip") {
                gzip = Some(accepted);
            } else if name.trim() == "*" {
                wildcard = Some(accepted);
            }
        }
    }
    gzip.or(wildcard).unwrap_or(false)
}

fn parse_query(query: Option<&str>) -> Map<String, Value> {
    let Some(query) = query else {
        return Map::new();
    };
    let decode = |value: &str| {
        percent_decode_str(&value.replace('+', " "))
            .decode_utf8_lossy()
            .into_owned()
    };
    query
        .split('&')
        .filter(|field| !field.is_empty())
        .map(|field| {
            let (key, value) = field.split_once('=').unwrap_or((field, ""));
            (decode(key), decode(value).into())
        })
        .collect()
}

fn reply(status: StatusCode, content_type: &'static str, body: Bytes, head: bool) -> Response {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, body.len())
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(if head {
            Body::empty()
        } else {
            Body::from(body)
        })
        .expect("fixed response headers")
}
