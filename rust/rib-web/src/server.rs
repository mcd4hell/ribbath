//! Direct Hyper 1.x + `tower_service::Service` HTTP engine with an optional
//! first-class Axum `Router` adapter.
//!
//! Standalone `serve` and `dev` run directly on `hyper` 1.x + `tokio` without
//! going through an Axum wrapper. Existing Axum applications can mount Ribbath
//! via `app(project)` or use `service(project)` as a transport-agnostic
//! `tower_service::Service`.

use std::convert::Infallible;
use std::future::{Future, poll_fn};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::pin::{Pin, pin};
use std::sync::{Arc, RwLock};
use std::task::{Context, Poll};
use std::time::Duration;

use axum::Router;
use axum::body::Body as AxumBody;
use axum::extract::State;
use bytes::{Bytes, BytesMut};
use http::{HeaderMap, Method, Request, Response, StatusCode, header};
use http_body::Body as HttpBody;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper_util::rt::TokioIo;
use notify::{EventKind, RecursiveMode, Watcher};
use percent_encoding::percent_decode_str;
use serde_json::{Map, Value};
use tower_service::Service;

use crate::Project;
use crate::runtime::{RibBody, parse_urlencoded};

const MAX_POST_BODY_BYTES: usize = 1_048_576;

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

/// Transport-agnostic Tower service backed by a compiled Ribbath `Project`.
/// Speaks standard `http::Request` / `http::Response<RibBody>` directly.
#[derive(Clone)]
pub struct RibService {
    snapshot: Snapshot,
}

impl RibService {
    pub fn new(project: Project) -> Self {
        Self {
            snapshot: Snapshot::Fixed(Arc::new(project)),
        }
    }

    fn live(state: Arc<RwLock<Arc<Project>>>) -> Self {
        Self {
            snapshot: Snapshot::Live(state),
        }
    }

    /// Dispatch any `http::Request` directly without going through Axum.
    pub async fn handle<B>(&self, request: Request<B>) -> Response<RibBody>
    where
        B: HttpBody<Data = Bytes> + Send + 'static,
    {
        handle_request(self.snapshot.current(), request).await
    }
}

impl<B> Service<Request<B>> for RibService
where
    B: HttpBody<Data = Bytes> + Send + 'static,
{
    type Response = Response<RibBody>;
    type Error = Infallible;
    type Future = Pin<Box<dyn Future<Output = Result<Self::Response, Self::Error>> + Send>>;

    fn poll_ready(&mut self, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn call(&mut self, request: Request<B>) -> Self::Future {
        let project = self.snapshot.current();
        Box::pin(async move { Ok(handle_request(project, request).await) })
    }
}

/// Create a standalone transport-agnostic `tower_service::Service` (`RibService`).
pub fn service(project: Project) -> RibService {
    RibService::new(project)
}

/// Adapt a compiled Ribbath `Project` into an `axum::Router` so it can be
/// merged alongside existing Axum API routes and Tower middleware.
pub fn app(project: Project) -> Router {
    let svc = RibService::new(project);
    Router::new().fallback(axum_bridge).with_state(svc)
}

/// Run the standalone Hyper 1.x HTTP server directly on Tokio (no Axum layer).
pub async fn serve(project: Project, address: SocketAddr) -> std::io::Result<()> {
    let base = project.base().to_owned();
    listen_hyper(RibService::new(project), address, &base).await
}

/// Run the live-recompiling development server directly on Hyper 1.x.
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
    let result = listen_hyper(RibService::live(state), address, &base).await;
    drop(watcher);
    loader.abort();
    result.map_err(|e| e.to_string())
}

async fn axum_bridge(
    State(svc): State<RibService>,
    request: Request<AxumBody>,
) -> Response<AxumBody> {
    let response = svc.handle(request).await;
    let (parts, body) = response.into_parts();
    Response::from_parts(parts, AxumBody::new(body))
}

async fn listen_hyper(svc: RibService, address: SocketAddr, base: &str) -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind(address).await?;
    println!(
        "Ribbath Rust (Hyper 1.x) · http://{}{}",
        listener.local_addr()?,
        if base.is_empty() { "/" } else { base }
    );

    let shutdown = tokio::signal::ctrl_c();
    tokio::pin!(shutdown);

    loop {
        tokio::select! {
            _ = &mut shutdown => {
                break;
            }
            accepted = listener.accept() => {
                let (stream, _) = match accepted {
                    Ok(pair) => pair,
                    Err(e) => {
                        eprintln!("accept error: {e}");
                        continue;
                    }
                };
                let io = TokioIo::new(stream);
                let conn_svc = svc.clone();
                tokio::spawn(async move {
                    let http_svc = service_fn(move |req: Request<hyper::body::Incoming>| {
                        let s = conn_svc.clone();
                        async move { Ok::<_, Infallible>(s.handle(req).await) }
                    });
                    if let Err(err) = http1::Builder::new()
                        .serve_connection(io, http_svc)
                        .await
                    {
                        if !err.is_incomplete_message() {
                            eprintln!("connection error: {err}");
                        }
                    }
                });
            }
        }
    }

    Ok(())
}

async fn handle_request<B>(project: Arc<Project>, request: Request<B>) -> Response<RibBody>
where
    B: HttpBody<Data = Bytes> + Send + 'static,
{
    let method = request.method().clone();
    let head = method == Method::HEAD;
    if !head && method != Method::GET && method != Method::POST {
        let mut response = reply(
            StatusCode::METHOD_NOT_ALLOWED,
            "text/plain; charset=utf-8",
            Bytes::from_static(b"Method not allowed"),
            false,
        );
        response.headers_mut().insert(
            header::ALLOW,
            "GET, HEAD, POST".parse().expect("valid Allow header"),
        );
        return response;
    }

    let Some(path) = project.strip_base(request.uri().path()).map(str::to_owned) else {
        return reply(
            StatusCode::NOT_FOUND,
            "text/plain; charset=utf-8",
            Bytes::from_static(b"Not found"),
            head,
        );
    };

    if method != Method::POST && path == "/api/health" {
        return reply(
            StatusCode::OK,
            "application/json",
            Bytes::from_static(br#"{"status":"ok","runtime":"rust","engine":"hyper"}"#),
            head,
        );
    }

    if method != Method::POST {
        let asset_path = percent_decode_str(&path).decode_utf8();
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
                    .body(RibBody::empty())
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
    }

    let query = parse_query(request.uri().query());
    let (parts, body) = request.into_parts();
    let payload = if method == Method::POST {
        match collect_body_limited(body, MAX_POST_BODY_BYTES).await {
            Ok(bytes) => bytes,
            Err(status) => {
                return reply(
                    status,
                    "text/plain; charset=utf-8",
                    Bytes::from_static(b"Request body too large or unreadable"),
                    false,
                );
            }
        }
    } else {
        Bytes::new()
    };

    project
        .handle_page(method, &path, query, parts.headers, payload)
        .await
}

async fn collect_body_limited<B>(body: B, limit: usize) -> Result<Bytes, StatusCode>
where
    B: HttpBody<Data = Bytes>,
{
    let mut body = pin!(body);
    let mut out = BytesMut::new();
    while let Some(frame) = poll_fn(|cx| body.as_mut().poll_frame(cx)).await {
        let frame = frame.map_err(|_| StatusCode::BAD_REQUEST)?;
        if let Ok(data) = frame.into_data() {
            if out.len().saturating_add(data.len()) > limit {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
            out.extend_from_slice(&data);
        }
    }
    Ok(out.freeze())
}

fn accepts_gzip(headers: &HeaderMap) -> bool {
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
    match query {
        Some(raw) => parse_urlencoded(raw),
        None => Map::new(),
    }
}

fn reply(status: StatusCode, content_type: &'static str, body: Bytes, head: bool) -> Response<RibBody> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, body.len())
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(if head {
            RibBody::empty()
        } else {
            RibBody::full(body)
        })
        .expect("fixed response headers")
}
