use std::fs;
use std::path::Path;

use axum::body::{Body, to_bytes};
use axum::http::{Method, Request, StatusCode, header};
use rib_web::{Project, app};
use serde_json::{Map, Value};
use tower::ServiceExt;

fn put(root: &Path, path: &str, source: &str) {
    let file = root.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, source).unwrap();
}

fn fixture() -> tempfile::TempDir {
    let root = tempfile::tempdir().unwrap();
    put(
        root.path(),
        "sayfalar/index.rib",
        "<Badge title=\"Hello\"><a href=\"/posts\">Posts</a></Badge>",
    );
    put(
        root.path(),
        "bilesenler/Badge.rib",
        "<section><strong>{title}</strong><slot /></section>",
    );
    put(
        root.path(),
        "sayfalar/posts/[id].rib",
        "<h1>{params.id}</h1><a HREF={query.link}>{query.q}</a>{#if found}<p>Loaded</p>{/if}",
    );
    put(root.path(), "sayfalar/posts/new.rib", "<h1>New post</h1>");
    put(root.path(), "genel/site.css", "body { margin: 0; }");
    root
}

#[tokio::test]
async fn markdown_pages_share_the_router_layout_export_and_codegen() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path();
    put(dir, "pages/_layout.rib", "<main><slot /></main>");
    put(dir, "pages/notes/index.md", "# Field notes\n\n**Hello** `{params.id}`");
    let project = Project::open(dir, "/docs").unwrap();
    let output = dir.join("dist");
    project.build(&output).unwrap();
    let expected = "<main><h1>Field notes</h1>\n<p><strong>Hello</strong> <code>{params.id}</code></p></main>";
    assert!(fs::read_to_string(output.join("notes/index.html")).unwrap().contains(expected));
    let response = app(project).oneshot(Request::get("/docs/notes").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    assert!(std::str::from_utf8(&bytes).unwrap().contains(expected));
    let module = rib_core::codegen::compile_project_to_rust(dir).unwrap();
    assert!(module.contains("Field notes"));
    put(dir, "pages/notes/index.rib", "<p>Conflict</p>");
    assert!(Project::open(dir, "").is_err());
    assert!(rib_core::codegen::compile_project_to_rust(dir).is_err());
}

#[tokio::test]
async fn native_http_serves_assets_rendered_pages_and_loader_data() {
    let root = fixture();
    let project = Project::open(root.path(), "/rib")
        .unwrap()
        .with_loader("/posts/{id}", |params, _| {
            Map::from_iter([("found".into(), Value::Bool(params["id"] == "hello world"))])
        })
        .unwrap();
    let app = app(project);
    let serve = |path, method, tag: Option<String>| {
        let mut request = Request::builder().uri(path).method(method);
        if let Some(tag) = tag {
            request = request.header(header::IF_NONE_MATCH, tag);
        }
        app.clone().oneshot(request.body(Body::empty()).unwrap())
    };

    let response = serve(
        "/rib/posts/hello%20world?q=%3Cb%3E&link=javascript%3Ablocked",
        Method::GET,
        None,
    )
    .await
    .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let html = to_bytes(response.into_body(), 4096).await.unwrap();
    let html = std::str::from_utf8(&html).unwrap();
    assert!(html.contains("<h1>hello world</h1><a>&lt;b&gt;</a><p>Loaded</p>"));

    let response = serve("/rib/site.css", Method::HEAD, None).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "text/css; charset=utf-8"
    );
    let etag = response.headers()[header::ETAG]
        .to_str()
        .unwrap()
        .to_owned();
    assert!(
        to_bytes(response.into_body(), 4096)
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        serve("/rib/site.css", Method::GET, Some(format!("W/{etag}")))
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_MODIFIED
    );
    assert_eq!(
        serve("/rib/api/health", Method::GET, None)
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        serve("/rib/absent", Method::GET, None)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        serve("/rib-above/", Method::GET, None)
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        serve("/rib/", Method::POST, None).await.unwrap().status(),
        StatusCode::METHOD_NOT_ALLOWED
    );
}

#[test]
fn output_can_replace_managed_exports_and_retains_unmanaged_directories() {
    let root = fixture();
    let output = root.path().join("dist");
    let project = Project::open(root.path(), "/prefix").unwrap();
    assert_eq!(project.route_count(), 3);
    assert_eq!(project.build(&output).unwrap(), 2);
    assert!(
        fs::read_to_string(output.join("index.html"))
            .unwrap()
            .contains("<strong>Hello</strong><a href=\"/prefix/posts\">")
    );
    assert!(output.join("posts/new/index.html").is_file());
    assert!(!output.join("posts/{id}/index.html").exists());
    fs::remove_file(root.path().join("sayfalar/posts/new.rib")).unwrap();
    assert_eq!(
        Project::open(root.path(), "/prefix")
            .unwrap()
            .build(&output)
            .unwrap(),
        1
    );
    assert!(!output.join("posts/new/index.html").exists());
    assert!(project.build(root.path().join("genel")).is_err());
    assert!(root.path().join("genel/site.css").is_file());
}

#[test]
fn component_cycles_fail_before_any_request() {
    let root = fixture();
    put(root.path(), "bilesenler/Badge.rib", "<Badge />");
    assert!(
        Project::open(root.path(), "")
            .err()
            .unwrap()
            .contains("Component cycle at <Badge>")
    );
}

#[tokio::test]
async fn compiled_islands_ship_initial_values_and_only_load_the_runtime_where_used() {
    let root = fixture();
    put(
        root.path(),
        "sayfalar/reactive.rib",
        r#"
        <section state:workers={3} state:batch={4}>
          <output bind:text={workers * batch}></output>
          <button on:click={workers = workers + 1} bind:disabled={workers >= 8}>Add worker</button>
        </section>
    "#,
    );
    let project = Project::open(root.path(), "/rib").unwrap();
    let (_, baseline) = project.render("/", Map::new());
    assert!(!baseline.contains("browser.js"));
    let (_, reactive) = project.render("/reactive", Map::new());
    assert!(reactive.contains("data-rib-island=\"1 2 1 2 3 4"));
    assert!(reactive.contains("<output data-rib-text=\"0\">12</output>"));
    assert!(reactive.contains("data-rib-disabled=\"1\" disabled type=\"button\""));
    assert!(reactive.contains("src=\"/rib/_rib/browser.js\""));

    let app = app(project);
    let asset = |encoding, etag: Option<String>| {
        let request = Request::builder()
            .uri("/rib/_rib/rib_browser_bg.wasm")
            .header(header::ACCEPT_ENCODING, encoding);
        let request = if let Some(etag) = etag {
            request.header(header::IF_NONE_MATCH, etag)
        } else {
            request
        };
        app.clone().oneshot(request.body(Body::empty()).unwrap())
    };
    let compressed = asset("gzip", None).await.unwrap();
    assert_eq!(
        compressed.headers()[header::CONTENT_TYPE],
        "application/wasm"
    );
    assert_eq!(compressed.headers()[header::VARY], "accept-encoding");
    assert_eq!(compressed.headers()[header::CONTENT_ENCODING], "gzip");
    let tag = compressed.headers()[header::ETAG]
        .to_str()
        .unwrap()
        .to_owned();
    let compressed = to_bytes(compressed.into_body(), 1_000_000).await.unwrap();
    let identity = asset("gzip;q=0, *;q=1", Some(tag.clone())).await.unwrap();
    assert_eq!(identity.status(), StatusCode::OK);
    assert!(!identity.headers().contains_key(header::CONTENT_ENCODING));
    let identity = to_bytes(identity.into_body(), 1_000_000).await.unwrap();
    use std::io::Read;
    let mut expanded = Vec::new();
    flate2::read::GzDecoder::new(&compressed[..])
        .read_to_end(&mut expanded)
        .unwrap();
    assert_eq!(&expanded[..], &identity[..]);
    assert_eq!(&identity[..4], b"\0asm");
    assert_eq!(
        asset("gzip", Some(tag)).await.unwrap().status(),
        StatusCode::NOT_MODIFIED
    );
}

#[test]
fn invalid_browser_directives_fail_project_check() {
    let root = fixture();
    put(
        root.path(),
        "sayfalar/invalid.rib",
        "<section state:workers={2}><output bind:text={missing}></output></section>",
    );
    let error = Project::open(root.path(), "").err().unwrap();
    assert!(error.contains("invalid.rib") && error.contains("unknown state variable"));
}

#[tokio::test]
async fn visibility_and_motion_render_and_select_the_motion_bundle() {
    let root = fixture();
    put(
        root.path(),
        "sayfalar/reveal.rib",
        r#"
        <section state:shown={0}>
          <button aria-controls="more" bind:expanded={shown} on:click={shown = 1 - shown}>More</button>
          <div id="more" bind:visible={shown} motion:enter="reveal" motion:exit-duration={120}>Details</div>
        </section>
    "#,
    );
    let project = Project::open(root.path(), "").unwrap();
    let (_, html) = project.render("/reveal", Map::new());
    assert!(html.contains("data-rib-expanded=\"0\" aria-expanded=\"false\""));
    assert!(html.contains("data-rib-visible=\"1\" hidden data-rib-motion-enter=\"reveal\" data-rib-motion-exit-duration=\"120\""));
    let response = app(project)
        .oneshot(
            Request::get("/_rib/rib_browser_bg.wasm")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(
        &to_bytes(response.into_body(), 1_000_000).await.unwrap()[..],
        include_bytes!("../browser-dist/motion/rib_browser_bg.wasm")
    );
}

#[test]
fn invalid_motion_timing_fails_project_check() {
    let root = fixture();
    put(
        root.path(),
        "sayfalar/invalid.rib",
        r#"<section motion:enter="fade" motion:duration={-5}>Details</section>"#,
    );
    let error = Project::open(root.path(), "").err().unwrap();
    assert!(error.contains("invalid.rib") && error.contains("invalid literal for motion:duration"));
}

#[test]
fn browser_runtime_not_injected_without_rendered_islands_and_404_receives_static_build() {
    let root = fixture();
    put(
        root.path(),
        "sayfalar/docs.rib",
        r#"<p data-example=" data-rib-island=&quot;1&quot;">{sample}</p>{#if active}<div state:n={1}><span bind:text={n}></span></div>{/if}"#,
    );
    put(
        root.path(),
        "sayfalar/docs.json",
        r#"{"sample":" data-rib-island=\"1\"","active":false}"#,
    );
    put(
        root.path(),
        "sayfalar/404.rib",
        r#"<p>{#if static_build}static-404{:else}live-404{/if}</p>"#,
    );
    put(
        root.path(),
        "sayfalar/spaced.rib",
        r#"<a href=" /posts">Posts</a>"#,
    );

    let project = Project::open(root.path(), "/rib").unwrap();
    let (_, docs_html) = project.render("/docs", Map::new());
    assert!(!docs_html.contains("/_rib/browser.js"));
    let (status, live_404) = project.render("/missing", Map::new());
    assert_eq!(status, 404);
    assert!(live_404.contains("live-404"));
    let (_, spaced_html) = project.render("/spaced", Map::new());
    assert!(spaced_html.contains(r#"href="/rib/posts""#));

    let output = root.path().join("dist");
    project.build(&output).unwrap();
    let static_404 = fs::read_to_string(output.join("404.html")).unwrap();
    assert!(static_404.contains("static-404"));
}

#[tokio::test]
async fn asset_etags_are_deterministic_across_project_loads() {
    let root = fixture();
    let one = app(Project::open(root.path(), "").unwrap());
    let two = app(Project::open(root.path(), "").unwrap());
    let fetch_tag = |router: axum::Router| async move {
        router
            .oneshot(Request::get("/site.css").body(Body::empty()).unwrap())
            .await
            .unwrap()
            .headers()[header::ETAG]
            .to_str()
            .unwrap()
            .to_owned()
    };
    assert_eq!(fetch_tag(one).await, fetch_tag(two).await);
}

#[tokio::test]
async fn async_loaders_run_in_parallel_with_typed_state_cookies_and_errors() {
    use std::sync::Arc;
    use std::time::Duration;
    use rib_web::{PageResponse, RibError, service};

    struct FakeDb {
        prefix: &'static str,
    }

    let root = fixture();
    put(
        root.path(),
        "sayfalar/_duzen.rib",
        "<html><body><nav>{nav_user}</nav><main><slot /></main></body></html>",
    );
    put(
        root.path(),
        "sayfalar/posts/[id].rib",
        "<h1>{heading}</h1><p>{summary}</p>",
    );

    let project = Project::open(root.path(), "")
        .unwrap()
        .with_state(Arc::new(FakeDb { prefix: "DB" }))
        .with_layout_loader(|ctx| async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            let user = ctx.cookie("session").unwrap_or("guest").to_owned();
            Ok(PageResponse::empty().with_data("nav_user", user))
        })
        .with_async_loader("/posts/{id}", |ctx| async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            let id = ctx.param("id").unwrap_or_default().to_owned();
            if id == "missing" {
                return Err(RibError::not_found());
            }
            let db = ctx.state::<Arc<FakeDb>>().unwrap();
            Ok(PageResponse::empty()
                .with_data("heading", format!("{}:{id}", db.prefix))
                .with_data("summary", ctx.query_param("q").unwrap_or("none"))
                .with_cache_control("public, max-age=60")
                .with_cookie("seen=1; Path=/"))
        })
        .unwrap();

    // Serve directly through transport-agnostic Tower `RibService` (no Axum!)
    let svc = service(project);
    let resp = svc
        .clone()
        .oneshot(
            Request::get("/posts/42?q=rust")
                .header(header::COOKIE, "theme=dark; session=ada")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.headers()[header::CACHE_CONTROL], "public, max-age=60");
    assert_eq!(resp.headers()[header::SET_COOKIE], "seen=1; Path=/");
    let body = to_bytes(Body::new(resp.into_body()), 8192).await.unwrap();
    let html = std::str::from_utf8(&body).unwrap();
    assert!(html.contains("<nav>ada</nav>"), "{html}");
    assert!(html.contains("<h1>DB:42</h1><p>rust</p>"), "{html}");

    let not_found = svc
        .oneshot(Request::get("/posts/missing").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(not_found.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn streaming_ssr_flushes_shell_immediately_and_streams_out_of_order_chunks() {
    use std::future::poll_fn;
    use std::pin::pin;
    use std::time::Duration;
    use http_body::Body as HttpBody;
    use rib_web::{PageResponse, service};

    let root = fixture();
    put(
        root.path(),
        "sayfalar/stream.rib",
        r#"@render = "stream"
<h1>{title}</h1>
{#await slow}<p>Loading slow...</p>{:then v}<p class="slow">{v}</p>{/await}
{#await fast}<p>Loading fast...</p>{:then v}<p class="fast">{v}</p>{/await}
{#await broken}<p>Loading broken...</p>{:then v}<p>{v}</p>{:catch err}<p class="err">{err.message}</p>{/await}"#,
    );

    let project = Project::open(root.path(), "")
        .unwrap()
        .with_async_loader("/stream", |_ctx| async move {
            Ok(PageResponse::empty()
                .with_data("title", "Streaming SSR")
                .defer("slow", async {
                    tokio::time::sleep(Duration::from_millis(60)).await;
                    Ok(Value::String("slow-done".into()))
                })
                .defer("fast", async {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                    Ok(Value::String("fast-done".into()))
                })
                .defer("broken", async {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    Err("upstream timeout".into())
                }))
        })
        .unwrap();

    let resp = service(project)
        .oneshot(Request::get("/stream").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    // Chunked streaming omits Content-Length so shell flushes immediately.
    assert!(!resp.headers().contains_key(header::CONTENT_LENGTH));

    let mut body = pin!(resp.into_body());
    let mut chunks = Vec::new();
    while let Some(frame) = poll_fn(|cx| body.as_mut().poll_frame(cx)).await {
        let data = frame.unwrap().into_data().unwrap();
        chunks.push(String::from_utf8(data.to_vec()).unwrap());
    }

    assert!(chunks.len() >= 4, "expected shell + deferred chunks, got {chunks:?}");
    assert!(chunks[0].contains("<h1>Streaming SSR</h1>"));
    assert!(chunks[0].contains("id=\"rp-0\""));
    assert!(chunks[0].contains("function $R(i)"));

    let full = chunks.join("");
    let fast_pos = full.find("fast-done").expect("fast chunk missing");
    let slow_pos = full.find("slow-done").expect("slow chunk missing");
    assert!(fast_pos < slow_pos, "fast chunk must stream before slow chunk:\n{full}");
    assert!(full.contains("upstream timeout"), "catch branch missing:\n{full}");
    assert!(full.ends_with("</body></html>"), "closing tags missing:\n{full}");
}

#[tokio::test]
async fn post_server_actions_enforce_csrf_and_support_422_and_303_prg() {
    use rib_web::{PageResponse, service};

    let root = fixture();
    put(
        root.path(),
        "sayfalar/contact.rib",
        r#"<h1>Contact</h1>{#if error}<p class="error">{error}</p>{/if}"#,
    );

    let project = Project::open(root.path(), "")
        .unwrap()
        .with_action("/contact", |ctx| async move {
            let fields = ctx.form_fields();
            let name = fields
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_owned();
            if name.is_empty() {
                return Ok(PageResponse::empty()
                    .with_status(StatusCode::UNPROCESSABLE_ENTITY)
                    .with_data("error", "Name is required"));
            }
            Ok(PageResponse::redirect("/thanks").with_cookie("submitted=1; Path=/"))
        })
        .unwrap();

    let svc = service(project);

    // Cross-site POST rejected by CSRF Origin check.
    let csrf = svc
        .clone()
        .oneshot(
            Request::post("/contact")
                .header(header::HOST, "app.local")
                .header(header::ORIGIN, "https://evil.example")
                .body(Body::from("name=Ada"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(csrf.status(), StatusCode::FORBIDDEN);

    // Invalid form re-renders with 422 Unprocessable Entity.
    let invalid = svc
        .clone()
        .oneshot(
            Request::post("/contact")
                .header(header::HOST, "app.local")
                .header(header::ORIGIN, "https://app.local")
                .body(Body::from("name=   "))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(invalid.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let body = to_bytes(Body::new(invalid.into_body()), 4096).await.unwrap();
    assert!(std::str::from_utf8(&body).unwrap().contains("Name is required"));

    // Valid form returns 303 See Other with cookie.
    let ok = svc
        .oneshot(
            Request::post("/contact")
                .header(header::HOST, "app.local")
                .header(header::ORIGIN, "https://app.local")
                .body(Body::from("name=Ada"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ok.status(), StatusCode::SEE_OTHER);
    assert_eq!(ok.headers()[header::LOCATION], "/thanks");
    assert_eq!(ok.headers()[header::SET_COOKIE], "submitted=1; Path=/");
}

#[test]
fn aot_codegen_generates_typed_routes_and_zero_json_pages() {
    let root = fixture();
    put(
        root.path(),
        "sayfalar/pricing.rib",
        r#"@props { plan: String, seats: i64 }
{@const total = seats * 10}
<section><h1>{plan | upper}</h1><p>{total}</p></section>
<style>section { padding: 1rem; }</style>"#,
    );
    let generated = rib_core::codegen::compile_project_to_rust(root.path()).unwrap();
    assert!(generated.contains("pub enum Route"), "{generated}");
    assert!(generated.contains("PostsId { id: String }"), "{generated}");
    assert!(generated.contains("pub struct PricingPage"), "{generated}");
    assert!(generated.contains("pub seats: i64,"), "{generated}");
    assert!(generated.contains("pub const SCOPED_CSS: &'static str"), "{generated}");
    assert!(!generated.contains("serde_json"), "AOT output must not use serde_json");
}
