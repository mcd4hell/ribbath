# Native Ribbath

Run the CLI from the Cargo workspace with `cargo run --locked -p rib-web -- <command>` or build the `rib` binary with `cargo build --locked --release -p rib-web`.

| Command | Behavior |
| --- | --- |
| `rib dev native-demo` | Watch project files and swap in a complete, successfully recompiled snapshot on Hyper 1.x. Reload the browser to view changes. |
| `rib check native-demo` | Check route conflicts, template syntax, component references and cycles. |
| `rib codegen native-demo --out src/generated_views.rs` | Compile `.rib` pages and components AOT into zero-JSON typed native Rust source code (`Route` enum, per-route CSS, SWAR escaping). |
| `rib start native-demo --listen 127.0.0.1:3100` | Compile once at startup and serve directly on Hyper 1.x + Tokio. |
| `rib build native-demo --base /ribbath` | Export static routes and assets with prefixed local URLs. |

## Project structure

```text
rib.toml
pages/
  _layout.rib
  index.rib
  404.rib
  notes/
    [id].rib
    [id].json
components/
  Button.rib
public/
  site.css
```

Use `title`, `description`, and `lang` in `rib.toml`. A JSON file next to a page provides static page data. Templates also receive `params`, `query`, `path`, `lang`, `title`, `description`, and `static_build`. The layout supplies the HTML document and gets the rendered page through its default slot.

`pages/index.rib` maps to `/`. `pages/notes/[id].rib` maps to `/notes/{id}` and `[...path].rib` captures a trailing path. Files and directories starting with an underscore are reserved. The CLI also recognizes `sayfalar`, `bilesenler`, `genel`, and `_duzen.rib` for migration. Select one folder per role.

## Templates

```html
{#if params.id}
  <h1>Entry {params.id}</h1>
{/if}

{#each items as item, i}
  <p>{i}. {item.title}</p>
{:else}
  <p>No entries yet.</p>
{/each}

<Button href="/notes">Browse entries</Button>
```

Expressions support paths, bracket indexing, scalar/array literals, unary ops (`!`, `-`), arithmetic (`+`, `-`, `*`, `/`, `%`), comparisons (`==`, `!=`, `<`, `<=`, `>`, `>=`), boolean logic (`&&`, `||`), null coalescing (`??`), ternary conditionals (`a ? b : c`), `{@const}` local bindings, named slots (`<slot name="header" />` / `<div slot="header">`), `{#await}` streaming suspense blocks, and compile-time validated pure pipe filters (`upper`, `lower`, `trim`, `len`, `empty`, `abs`, `round`, `json`, `default`, `truncate`, `join`).

Optional `@props { field: RustType, ... }` and `@render = "static" | "dynamic" | "stream"` directives enable zero-JSON Ahead-of-Time (AOT) Rust code generation via `rib codegen` or `rib_core::codegen::compile_project_to_rust`. HTML text and attributes are escaped via an 8-byte SWAR fast-path escaper, while style blocks are scoped to the template and collected in `/_rib/scoped.css` (or per-route tree-shaken in AOT codegen).

JavaScript `<script>` blocks, general-purpose client expressions, and keyed-list JS motion remain available through the [legacy JavaScript toolchain](legacy-framework.md).

## Reactive controls

An island is an HTML element with local state. The same expressions provide the initial HTML and the browser updates.

```html
<section state:count={2}>
  <output aria-label="Workers" bind:text={count}></output>
  <button on:click={count = count + 1} bind:disabled={count >= 8}>Add a worker</button>
</section>
```

- `state:name` declares a signed 32-bit integer. An island can declare up to 32 variables.
- `on:click` assigns one variable and belongs on a `button`. Its initial disabled state lasts until WebAssembly starts.
- `bind:text` writes numeric output to an empty element. `bind:disabled` uses a comparison or an integer, with zero interpreted as false.
- `bind:visible` controls the `hidden` attribute. `bind:expanded` sets `aria-expanded` to `true` or `false`. Use both with the same expression for an accessible disclosure.

Expressions support arithmetic, comparisons, parentheses and unary negation. Overflow and division by zero leave the last valid result in place. State names are local to the island and its template. Keep regular `{value}` interpolation for server-rendered data. Each rendered island instance owns its own state.

## Component motion

Configure the element that opens and closes. Keep the controlling button visible and use `aria-controls` to link it to the region.

```html
<section state:open={0}>
  <button aria-controls="build-output" bind:expanded={open} on:click={open = 1 - open}>
    Build output
  </button>
  <div id="build-output" bind:visible={open}
       motion:enter="reveal" motion:exit="reveal"
       motion:duration={180} motion:exit-duration={120}>
    <p>The export contains HTML and public assets.</p>
  </div>
</section>
```

| Directive | Accepted values |
| --- | --- |
| `motion:enter`, `motion:exit` | `fade`, `slide-up`, `slide-down`, `scale`, `reveal`, or `none` |
| `motion:duration`, `motion:delay` | An integer from 0 to 2,000 milliseconds. The defaults are 180 ms on entry, 120 ms on exit, and no delay. Zero duration plays instantly. |
| `motion:exit-duration`, `motion:exit-delay` | Exit-only overrides for the common timing |
| `motion:easing` | `enter`, `exit`, `standard`, or `linear`. The default follows the direction. |

Opening keeps the original DOM node. Closing makes it inert immediately and sets `hidden` after the effect ends. Reopening during an exit cancels that exit and continues from the current visual state. Reduced motion and browsers without Web Animations apply the final state immediately. Keep the browser's default handling of `[hidden]` in component styles.

## Page navigation

Set `browser_navigation = true` in `rib.toml`. In the layout, put `data-rib-outlet` on the element that wraps the page slot and give it `tabindex="-1"` so the router can focus it. Add `data-rib-link` to links that should use the client router. Use `data-rib-nav` on a shared menu to keep its `aria-current` values in sync.

The router loads the destination HTML, replaces the outlet, updates page metadata and restores scroll on Back. Modified clicks, same-page anchors, and links outside the application use browser navigation. On a failed request or missing destination outlet, the link falls back to a full page load.

Add `motion:enter` to the outlet to play an effect after a client-routed page commits. The darkrib demo uses a 155 ms fade. The initial server-rendered page appears immediately. You can also style the client-routed outlet via `[data-rib-arrived]`. Use the same shared layout across client-routed pages so the header and theme controls persist. The native server and static export both support a base prefix.

## Async data loaders, Streaming SSR, and Server Actions

```rust
use std::sync::Arc;
use rib_web::{PageResponse, Project, RibError, serve, service};
use serde_json::Value;

let project = Project::open("native-demo", "")?
    .with_state(Arc::new(db_pool))
    .with_layout_loader(|ctx| async move {
        let user = ctx.cookie("session").unwrap_or("guest").to_owned();
        Ok(PageResponse::empty().with_data("current_user", user))
    })
    .with_async_loader("/posts/{id}", |ctx| async move {
        let id = ctx.param("id").ok_or_else(RibError::not_found)?.to_owned();
        Ok(PageResponse::empty()
            .with_data("id", id.clone())
            .with_cache_control("public, max-age=60")
            .defer("comments", async move {
                // Streams out-of-order into `{#await comments}` once ready
                Ok(Value::Array(vec![]))
            }))
    })?
    .with_action("/posts/{id}", |ctx| async move {
        let fields = ctx.form_fields();
        let _ = fields;
        Ok(PageResponse::redirect("/posts/thanks"))
    })?;

// Standalone Hyper 1.x server (no Axum layer):
serve(project, "127.0.0.1:3100".parse()?).await?;
```

- **Parallel execution:** The root layout loader and matched route async loader execute concurrently via `tokio::join!`.
- **Out-of-Order Streaming SSR:** Register deferred futures with `PageResponse::defer("key", async { ... })` and consume them in `{#await key}...{:then v}...{:catch err}...{/await}`. The initial shell flushes immediately; each chunk streams as soon as its future completes, and disconnecting aborts in-flight futures.
- **Progressive `POST` Actions:** `with_action` verifies `Origin`/`Host` for CSRF protection, supports `422 Unprocessable Entity` validation re-renders, and `303 See Other` redirects.
- **Transport-agnostic engine:** Use `serve(project, addr)` for direct Hyper 1.x serving, `service(project)` for a standard `tower_service::Service<http::Request<B>, Response = http::Response<RibBody>>`, or `app(project)` to merge into an existing `axum::Router`. Synchronous `with_loader` remains supported.

## Static output

`build` writes static routes as `index.html`, copies public files, and exports `404.html`. Request-time routes and routes with loaders stay on the Rust server. The generated destination has an ownership marker so repeating `build` replaces the old export without retaining removed pages. Use a separate output directory for other files.

## Browser artifacts

Standard Cargo builds use the browser artifacts checked into `rust/rib-web/browser-dist`. To rebuild them after changing the Rust browser code, install the Rust WebAssembly target and matching wasm-bindgen CLI.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
cargo build --locked --profile browser --target wasm32-unknown-unknown -p rib-browser
wasm-bindgen --target web --no-typescript --out-dir rust/rib-web/browser-dist/state target/wasm32-unknown-unknown/browser/rib_browser.wasm
cargo build --locked --profile browser --target wasm32-unknown-unknown -p rib-browser --features motion
wasm-bindgen --target web --no-typescript --out-dir rust/rib-web/browser-dist/motion target/wasm32-unknown-unknown/browser/rib_browser.wasm
cargo build --locked --profile browser --target wasm32-unknown-unknown -p rib-browser --features navigation
wasm-bindgen --target web --no-typescript --out-dir rust/rib-web/browser-dist/navigation target/wasm32-unknown-unknown/browser/rib_browser.wasm
```

For the browser regression suite, use Node.js 22 or later and Chrome or Edge. The first run uses a running native demo. The second serves the prefixed export directly from disk.

```sh
node test/native-browser.mjs http://127.0.0.1:3100
cargo run --locked -p rib-web -- build native-demo --base /ribbath
node test/native-browser.mjs --static
```
