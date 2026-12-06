//! Transport-agnostic async runtime primitives for Ribbath:
//! - Typed shared state (`StateMap` / `RequestContext::state::<T>()`)
//! - Async request context (params, query, headers, cookies, form & JSON body)
//! - Rich `PageResponse` (status, headers, cookies, redirects, deferred streaming futures)
//! - `RibBody` implementing `http_body::Body` for zero-copy static/SSR and Out-of-Order Streaming SSR.

use std::any::{Any, TypeId};
use std::collections::HashMap;
use std::convert::Infallible;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use bytes::Bytes;
use http::header::{self, HeaderName, HeaderValue};
use http::{HeaderMap, Method, StatusCode};
use http_body::{Body as HttpBody, Frame, SizeHint};
use percent_encoding::percent_decode_str;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use tokio::sync::mpsc;

/// Boxed async computation backing `{#await}` Out-of-Order Streaming SSR blocks.
pub type DeferredFuture =
    Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'static>>;

/// Async route/layout loader function object.
pub type AsyncLoaderFn = dyn Fn(RequestContext) -> Pin<Box<dyn Future<Output = Result<PageResponse, RibError>> + Send>>
    + Send
    + Sync;

/// Type-erased map storing typed shared application state (`PgPool`, `Config`, etc.).
#[derive(Default, Clone)]
pub(crate) struct StateMap {
    values: HashMap<TypeId, Arc<dyn Any + Send + Sync>>,
}

impl StateMap {
    pub(crate) fn insert<T: Send + Sync + 'static>(&mut self, value: T) {
        self.values.insert(TypeId::of::<T>(), Arc::new(value));
    }

    pub(crate) fn get<T: Send + Sync + 'static>(&self) -> Option<&T> {
        self.values
            .get(&TypeId::of::<T>())
            .and_then(|entry| entry.downcast_ref::<T>())
    }
}

/// Request context passed into async loaders, layout loaders, and `POST` server actions.
#[derive(Clone)]
pub struct RequestContext {
    pub method: Method,
    pub path: String,
    pub params: Map<String, Value>,
    pub query: Map<String, Value>,
    pub headers: HeaderMap,
    pub body: Bytes,
    state: Arc<StateMap>,
}

impl RequestContext {
    pub(crate) fn new(
        method: Method,
        path: String,
        params: Map<String, Value>,
        query: Map<String, Value>,
        headers: HeaderMap,
        body: Bytes,
        state: Arc<StateMap>,
    ) -> Self {
        Self {
            method,
            path,
            params,
            query,
            headers,
            body,
            state,
        }
    }

    /// Borrow typed shared application state registered via `Project::with_state`.
    pub fn state<T: Send + Sync + 'static>(&self) -> Option<&T> {
        self.state.get::<T>()
    }

    /// Read a decoded route parameter as `&str`.
    pub fn param(&self, key: &str) -> Option<&str> {
        self.params.get(key).and_then(Value::as_str)
    }

    /// Read a decoded query parameter as `&str`.
    pub fn query_param(&self, key: &str) -> Option<&str> {
        self.query.get(key).and_then(Value::as_str)
    }

    /// Read a request header value as `&str`.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }

    /// Read a named cookie from the `Cookie` request header.
    pub fn cookie(&self, name: &str) -> Option<&str> {
        for header_val in self.headers.get_all(header::COOKIE) {
            let Ok(raw) = header_val.to_str() else {
                continue;
            };
            for pair in raw.split(';') {
                if let Some((k, v)) = pair.trim().split_once('=') {
                    if k.trim() == name {
                        return Some(v.trim());
                    }
                }
            }
        }
        None
    }

    /// Parse `application/x-www-form-urlencoded` body fields into a JSON map.
    pub fn form_fields(&self) -> Map<String, Value> {
        let Ok(raw) = std::str::from_utf8(&self.body) else {
            return Map::new();
        };
        parse_urlencoded(raw)
    }

    /// Deserialize a JSON request body into a typed Rust struct.
    pub fn json_body<T: DeserializeOwned>(&self) -> Result<T, String> {
        serde_json::from_slice(&self.body).map_err(|e| format!("invalid JSON body: {e}"))
    }
}

/// Structured result returned by async loaders and server actions.
pub struct PageResponse {
    pub data: Map<String, Value>,
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub deferred: Vec<(String, DeferredFuture)>,
    pub redirect: Option<(StatusCode, String)>,
}

impl Default for PageResponse {
    fn default() -> Self {
        Self::empty()
    }
}

impl PageResponse {
    pub fn empty() -> Self {
        Self {
            data: Map::new(),
            status: StatusCode::OK,
            headers: HeaderMap::new(),
            deferred: Vec::new(),
            redirect: None,
        }
    }

    pub fn ok(data: Map<String, Value>) -> Self {
        Self {
            data,
            status: StatusCode::OK,
            headers: HeaderMap::new(),
            deferred: Vec::new(),
            redirect: None,
        }
    }

    /// Return a `303 See Other` redirect (standard Post-Redirect-Get pattern).
    pub fn redirect(location: impl Into<String>) -> Self {
        Self {
            redirect: Some((StatusCode::SEE_OTHER, location.into())),
            ..Self::empty()
        }
    }

    /// Return a `308 Permanent Redirect`.
    pub fn permanent_redirect(location: impl Into<String>) -> Self {
        Self {
            redirect: Some((StatusCode::PERMANENT_REDIRECT, location.into())),
            ..Self::empty()
        }
    }

    /// Insert a resolved template data field.
    pub fn with_data(mut self, key: impl Into<String>, value: impl Into<Value>) -> Self {
        self.data.insert(key.into(), value.into());
        self
    }

    /// Register an async deferred computation for `{#await key}` Out-of-Order Streaming SSR.
    pub fn defer<F>(mut self, key: impl Into<String>, future: F) -> Self
    where
        F: Future<Output = Result<Value, String>> + Send + 'static,
    {
        self.deferred.push((key.into(), Box::pin(future)));
        self
    }

    /// Override the HTTP response status code (for example `422 Unprocessable Entity`).
    pub fn with_status(mut self, status: StatusCode) -> Self {
        self.status = status;
        self
    }

    /// Attach a response header (preserves multiple `Set-Cookie` headers).
    pub fn with_header(mut self, name: HeaderName, value: HeaderValue) -> Self {
        self.headers.append(name, value);
        self
    }

    /// Set a `Cache-Control` directive (overrides the default `no-store`).
    pub fn with_cache_control(mut self, directive: &str) -> Self {
        if let Ok(val) = HeaderValue::from_str(directive) {
            self.headers.insert(header::CACHE_CONTROL, val);
        }
        self
    }

    /// Append a `Set-Cookie` header.
    pub fn with_cookie(mut self, cookie: &str) -> Self {
        if let Ok(val) = HeaderValue::from_str(cookie) {
            self.headers.append(header::SET_COOKIE, val);
        }
        self
    }
}

impl From<Map<String, Value>> for PageResponse {
    fn from(data: Map<String, Value>) -> Self {
        Self::ok(data)
    }
}

/// Errors that an async loader or server action can return cleanly.
#[derive(Debug, Clone)]
pub enum RibError {
    NotFound,
    Redirect(StatusCode, String),
    Status(StatusCode, String),
    Internal(String),
}

impl RibError {
    pub fn not_found() -> Self {
        Self::NotFound
    }

    pub fn redirect(location: impl Into<String>) -> Self {
        Self::Redirect(StatusCode::SEE_OTHER, location.into())
    }

    pub fn status(status: StatusCode, message: impl Into<String>) -> Self {
        Self::Status(status, message.into())
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal(message.into())
    }
}

impl std::fmt::Display for RibError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound => f.write_str("Not found"),
            Self::Redirect(code, loc) => write!(f, "Redirect {code} -> {loc}"),
            Self::Status(code, msg) => write!(f, "{code}: {msg}"),
            Self::Internal(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for RibError {}

/// HTTP response body supporting zero-copy full payloads and chunked Streaming SSR.
pub enum RibBody {
    Full(Option<Bytes>),
    Stream(mpsc::UnboundedReceiver<Bytes>),
}

impl RibBody {
    pub fn empty() -> Self {
        Self::Full(None)
    }

    pub fn full(bytes: impl Into<Bytes>) -> Self {
        let bytes = bytes.into();
        if bytes.is_empty() {
            Self::Full(None)
        } else {
            Self::Full(Some(bytes))
        }
    }

    pub fn stream(rx: mpsc::UnboundedReceiver<Bytes>) -> Self {
        Self::Stream(rx)
    }
}

impl HttpBody for RibBody {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
        match self.get_mut() {
            Self::Full(slot) => Poll::Ready(slot.take().map(|b| Ok(Frame::data(b)))),
            Self::Stream(rx) => rx
                .poll_recv(cx)
                .map(|opt| opt.map(|b| Ok(Frame::data(b)))),
        }
    }

    fn is_end_stream(&self) -> bool {
        match self {
            Self::Full(slot) => slot.is_none(),
            Self::Stream(_) => false,
        }
    }

    fn size_hint(&self) -> SizeHint {
        match self {
            Self::Full(Some(bytes)) => SizeHint::with_exact(bytes.len() as u64),
            Self::Full(None) => SizeHint::with_exact(0),
            Self::Stream(_) => SizeHint::default(),
        }
    }
}

pub(crate) fn parse_urlencoded(input: &str) -> Map<String, Value> {
    let decode = |value: &str| {
        percent_decode_str(&value.replace('+', " "))
            .decode_utf8_lossy()
            .into_owned()
    };
    input
        .split('&')
        .filter(|field| !field.is_empty())
        .map(|field| {
            let (key, value) = field.split_once('=').unwrap_or((field, ""));
            (decode(key), decode(value).into())
        })
        .collect()
}
