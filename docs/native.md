# Native Ribbath

Run the CLI from the Cargo workspace with `cargo run --locked -p rib-web -- <command>` or build the `rib` binary with `cargo build --locked --release -p rib-web`.

| Command | Behavior |
| --- | --- |
| `rib dev native-demo` | Watch project files and swap in a complete, successfully recompiled snapshot. Reload the browser to view changes. |
| `rib check native-demo` | Check route conflicts, template syntax, component references and cycles. |
| `rib start native-demo --listen 127.0.0.1:3100` | Compile once at startup and render requests with the same set of templates. |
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

Expressions support paths, scalar JSON literals and negation. Components use PascalCase file names. Properties retain their JSON types when passed as individual expressions. HTML text and attributes are escaped, while style blocks are scoped to the template and collected in `/_rib/scoped.css`.

Script blocks, async template blocks, and general-purpose client bindings use the [legacy JavaScript toolchain](legacy-framework.md).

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

## Rust data loaders

```rust
use rib_web::{Project, app};
use serde_json::Map;

let project = Project::open("native-demo", "")?
    .with_loader("/patterns/{name}", |params, _query| {
        Map::from_iter([("selected".into(), params["name"].clone())])
    })?;
let router = app(project);
```

The loader receives decoded route parameters and query fields. It returns additional template data. The router is an Axum router, so an application can register Rust API handlers alongside pages. The CLI exposes `GET /api/health` with a JSON status.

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
