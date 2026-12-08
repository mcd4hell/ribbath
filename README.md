# Ribbath

[Türkçe rehber — mimari, kurulum ve hız testleri](README.tr.md)

Ribbath is a Rust-native web framework for file-based routing, server-rendered `.rib` templates, and static exports. **darkrib** is its component kit, with light and dark themes and self-hosted Montserrat.

Choose the **Rust framework** to use the native renderer from this repository. Install **`ribbath` from npm** for the JavaScript CLI and its starter project.

The native framework accepts two page formats. Use **Markdown** for guides, posts, and documentation, or **`.rib`** for components, bindings, and request data. The Markdown examples below use the Rust CLI. The published JavaScript CLI (`ribbath@0.2.0`) supports `.rib` pages.

## Publish a Markdown page

Add `pages/notes/first-post.md` to a native project:

```markdown
# First post

Ribbath turns this paragraph into HTML. It supports **emphasis**, links, lists, and fenced code.
```

Open `/notes/first-post` in the development server. A static build writes `notes/first-post/index.html` under the output directory. CommonMark is rendered when the project loads, and the page uses the site's layout. Braces in prose or code stay literal. Use relative links to keep documents portable under a deployment prefix. [Example Markdown source](native-demo/pages/guide/markdown.md)

[Run locally](#run-locally) · [Trace a request](#trace-a-request) · [Follow a click](#follow-a-click) · [Read the benchmarks](#request-time-ssr-benchmark) · [Explore the source](#explore-the-source)

### Compiler example

A template such as `<p>Hello, {user.name}!</p>` compiles to two `Static` instructions around one `Expr`. On each request, the Rust renderer writes the opening fragment, looks up and HTML-escapes `user.name`, and writes the closing fragment.

![A .rib template alongside its Static, Expr, and Static render instructions](docs/screens/rib-render-instructions.svg)

## Try the live demo

Open [Reactive controls](https://mcd4hell.github.io/ribbath/native/ui/#reactivity) and click **+** beside **Workers** once. Workers increases from 2 to 3, and **Tasks per batch** changes from 8 to 12.

## Run locally

### Rust framework

Clone the repository and run this command from its root with a current stable Rust toolchain.

```sh
cargo run --locked -p rib-web -- dev native-demo
```

Open [the local demo](http://127.0.0.1:3100/). To try a route of your own, create `hello/pages/index.rib` in the repository and paste in the line below.

```html
<h1>Hello, Ribbath!</h1>
```

Run `cargo run --locked -p rib-web -- dev hello` after stopping the demo, then open the same URL.

![darkrib UI kit in light mode](docs/screens/native-kit-light.png)

[View the dark theme](docs/screens/native-kit-dark.png)

```sh
cargo run --locked -p rib-web -- check native-demo
cargo run --locked --release -p rib-web -- start native-demo
cargo run --locked --release -p rib-web -- build native-demo --base /ribbath
```

The build writes HTML and public assets to `native-demo/dist/`. The `--base` option is for hosts that mount the site under a prefix.

### JavaScript CLI from npm

In a separate directory with Node.js 20 or later, install the package and start its sample site.

```sh
npm install ribbath
npm exec -- rib new my-site
npm exec -- rib dev my-site
```

Open [the JavaScript demo locally](http://localhost:3000/) or [try the hosted example](https://mcd4hell.github.io/ribbath/). Run `npm exec -- rib build my-site` to build into `my-site/dist/`.

## How it works

- **Compiler & AOT Codegen.** The Rust parser, Pratt expression compiler, SWAR 8-byte HTML escaper, and CSS scoper compile `.rib` templates into optimized IR for instant dev reload or **Ahead-of-Time (AOT) zero-JSON typed Rust code** (`rib codegen`) with compile-time `Route` enums and per-route scoped CSS.
- **Async Runtime & Streaming SSR.** Standalone servers run directly on **Hyper 1.x + Tokio** via a transport-agnostic `tower_service::Service` (`RibService`), with an optional Axum adapter (`app(project)`). Supports typed shared state (`with_state`), parallel layout + page async loaders (`with_async_loader` / `with_layout_loader`), Out-of-Order Streaming SSR (`{#await}` + `PageResponse::defer` with cancellation-on-disconnect), and CSRF-checked `POST` server actions (`with_action`).
- **Browser runtime.** Rust compiles local state and its bindings into a compact program. WebAssembly updates the affected DOM nodes. The shared motion engine handles page transitions and component reveals with configurable effects, timing, and reduced-motion support.
- **Development.** The Rust CLI recompiles changed projects in the background and serves the latest valid snapshot.
- **darkrib.** The HTML component kit combines browser-native controls, local reactive state, responsive examples, and a shared theme.

See [native framework documentation](docs/native.md) and [the darkrib design system](DESIGN.md).

### Trace a request

With the native demo running locally, open [a request with two input values](http://127.0.0.1:3100/patterns/build?name=Ada). The page displays **build** under *Route parameter* and **Ada** under *Project name*. Both inputs are called `name` in the template. Their origins determine how the template reads them.

```mermaid
flowchart TD
    A["GET /patterns/build?name=Ada"] --> B["Match pages/patterns/[name].rib"]
    B --> C["Bind params.name to build and query.name to Ada"]
    C --> D["Evaluate the compiled template against this request"]
    D --> E["Send the rendered HTML document"]
```

The page reads the path segment through `{params.name}`. A conditional reads the query string. Remove `?name=Ada` and reload the page to see the second branch produce *Not provided*. Each branch has its own instruction list, so the compiler can merge adjacent literal markup within either branch before it knows which branch a request will take. [Demo template](native-demo/pages/patterns/%5Bname%5D.rib) · [Rust renderer](rust/rib-core/src/render.rs)

For application data, register a loader on the route. The loader receives decoded path parameters and query fields and returns extra template values. The application can also mount an API handler on the Axum router. A static build exports the fixed pages to disk, while routes that need a loader or request data run on the server. [Data loader example](docs/native.md#rust-data-loaders)

### Follow a click

The worker calculator in the demo starts with two workers and four tasks per worker. This smaller version has the same dependency between the button and the total. Paste it into the `hello/pages/index.rib` route from the quick start.

```html
<section state:workers={2} state:batch={4}>
  <button on:click={workers = workers + 1} bind:disabled={workers >= 8}>
    Add a worker
  </button>
  <p>Tasks per worker: <output bind:text={batch}></output></p>
  <p>Tasks per batch: <output bind:text={workers * batch}></output></p>
</section>
```

1. **First render.** The server writes the initial values into HTML. It also emits a small program describing the local state, button action, and bindings. The WebAssembly runtime attaches those bindings to the existing elements.
2. **First click.** The action changes `workers` from 2 to 3. Each state variable occupies one bit in a 32-bit mask. The runtime compares the changed bit with the variables each binding reads. The total reads both variables, so it changes from 8 to 12. The tasks-per-worker output reads only `batch` and keeps its original text node.
3. **At eight workers.** The same update evaluates `workers >= 8` and disables the button. An island can have up to 32 local integer variables. Arithmetic overflow or division by zero leaves the last valid value in place. [State program](rust/rib-state/src/lib.rs) · [Browser update loop](rust/rib-browser/src/browser.rs)

### What happens during a rebuild?

The development server holds a reference to the most recent successfully compiled project. A request takes a reference to that snapshot and releases the read lock before rendering HTML. A background rebuild can then finish and install a new project while the first request continues rendering against the old snapshot. If a template edit fails to compile, the last successful snapshot continues serving pages. [Development server](rust/rib-web/src/server.rs)

### What changes during navigation?

The native router can keep the header, theme controls, and layout mounted across pages. Enable `browser_navigation` in `rib.toml`, mark a link with `data-rib-link`, and wrap the replaceable part of the layout in `data-rib-outlet`. Following that link fetches the destination HTML, replaces the outlet, and updates the page metadata. Back navigation restores the scroll position. A failed fetch or a missing outlet falls back to loading the destination document. [Navigation guide](docs/native.md#page-navigation)

### Choose a native rendering path

| Goal | Entry point | Result |
| --- | --- | --- |
| Generate typed Rust views | `cargo run --locked -p rib-web -- codegen native-demo --out generated_views.rs` | A Rust module with route variants and render functions for use in an application. |
| Load data before rendering | Register `with_async_loader` or `with_layout_loader` | Loaders provide data to the template. Layout and page loaders can run concurrently. |
| Send the page before slow data is ready | Return deferred work with `PageResponse::defer` and use a native `{#await}` block | The server sends an HTML shell, followed by completed fragments. |
| Handle a form submission | Register a POST handler with `with_action` | The native service dispatches the action with CSRF checks. |

The standalone server runs on Hyper and Tokio. For integration into another Rust application, use the Tower service or mount the Axum adapter. [Native API examples](docs/native.md)

## Request-time SSR benchmark

In the recorded benchmark of the earlier native renderer, both servers rendered the same dynamic item page and five list rows. **Ribbath served 2,517 requests/s** and **Next.js 16.5.0 served 546 requests/s**. The median p95 was **14.78 ms** and **24.76 ms**, respectively. These measurements predate the v2 engine and Markdown support.

Each trial used eight concurrent clients and 1,200 measured requests after 160 warm-up requests. The charts show all five trials on the same Ryzen 5 5600 machine. Ribbath's throughput ranged from 1,089 to 3,106 requests/s across those runs.

![Requests per second across five trials for Ribbath and Next.js. Higher is better.](docs/screens/ssr-requestsPerSecond-tr.png)

![95th-percentile response time in milliseconds across the same five trials. Lower is better.](docs/screens/ssr-p95Ms-tr.png)

Both servers rendered the same main content. Ribbath returned 386 bytes of uncompressed HTML and Next.js returned 6,223 bytes. The timings include receiving the full response body. See the [raw trial data](bench/results/windows-ssr-islands.json), [reproduction commands](bench/README.md), and [browser performance measurements](docs/performance-audit.md).

The native server transfers about **26.6 KiB** for reactive controls or **49.1 KiB** with client navigation enabled. These measurements include gzip-compressed WebAssembly, the browser bridge, and the module loader. HTML-only pages with client navigation disabled download no browser runtime.

### Reproduce the server measurements

Run the harness from the repository root. It starts each production server on a free local port, checks the main HTML against the expected heading and five rows, and then begins warm-up. Trial order alternates between frameworks. The request IDs cycle through 41 values, and the client reads each complete response with compression disabled.

```sh
cargo build --locked --release -p rib-web
npm ci --prefix bench/next
npm run build --prefix bench/next
node bench/ssr.mjs
```

Read `trials` in the JSON output to see individual runs. For each trial, p95 is the 1,140th duration among 1,200 requests sorted fastest to slowest. The summary reports the median of the five trial-level p95 values. Throughput counts responses completed by all eight concurrent clients over elapsed time. [Benchmark harness](bench/ssr.mjs)

## Project status

| Capability | Rust framework | JavaScript CLI |
| --- | --- | --- |
| Page files | `.rib` templates and CommonMark `.md` pages | `.rib` templates |
| Template compiler | Full Pratt expressions, pipes, `{@const}`, named slots, SWAR escaping, and AOT zero-JSON Rust codegen (`rib codegen`) | JavaScript compiler |
| Server data & streaming | Async loaders, parallel layout fan-out, typed state, CSRF-checked `POST` actions, and Out-of-Order Streaming `{#await}` directly on Hyper 1.x / Tower (plus Axum adapter) | Node HTTP + `{#await}` blocks |
| Local interactivity | Integer state, button actions, and bindings for text, disabled state, visibility, and disclosure | JavaScript state and general-purpose client expressions |
| Motion | Built-in enter and exit effects | Enter and exit transitions, keyed-list motion, and custom JavaScript keyframes |

See the [native motion guide](docs/native.md#component-motion) and the [JavaScript guide](docs/legacy-framework.md) for examples.

## Explore the source

| If you want to understand… | Start here |
| --- | --- |
| How HTML, expressions, branches, and loops become render instructions | [Native template compiler](rust/rib-core/src/render.rs) |
| How a button action and its dependencies are represented | [Shared state program](rust/rib-state/src/lib.rs) |
| How routes, assets, and a static export fit into one project | [Project implementation](rust/rib-web/src/project.rs) |
| How a complete page uses the darkrib component kit | [Demo gallery template](native-demo/pages/ui.rib) |
| How the npm compiler generates JavaScript | [JavaScript compiler](src/compiler/index.js) |

## Verify a change

From the repository root, run the Rust workspace tests and install the npm dependencies for the JavaScript compiler, numerical routines, and darkrib CSS tests.

```sh
cargo test --workspace --locked
npm ci
npm test
```

For browser changes, start the native demo and run `node test/native-browser.mjs http://127.0.0.1:3100` in a second terminal with Node.js 22+ and Chrome or Edge available. The suite exercises DOM updates, history, focus, and reduced-motion behavior. To check deployment under a URL prefix, build the demo with `--base /ribbath` and run `node test/native-browser.mjs --static` against the exported files. [Browser tests](test/native-browser.mjs) · [CI workflow](.github/workflows/ci.yml)

[MIT License](LICENSE)
