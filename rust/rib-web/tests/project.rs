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
