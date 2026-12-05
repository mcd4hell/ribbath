# Ribbath

[Türkçe rehber — mimari, kurulum ve hız testleri](README.tr.md)

Ribbath is a Rust-native web framework for file-based routing, server-rendered `.rib` templates, and static exports. **darkrib** is its component kit, with light and dark themes and self-hosted Montserrat.

Choose the **Rust framework** to use the native renderer from this repository. Install **`ribbath` from npm** for the JavaScript CLI and its starter project.

### Compiler example

A template such as `<p>Hello, {user.name}!</p>` compiles to two `Static` instructions around one `Expr`. On each request, the Rust renderer copies the static fragments, then looks up and HTML-escapes `user.name` for the expression.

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

- **Compiler.** The Rust parser and CSS scoper lower `.rib` templates to render instructions. Static HTML is assembled at compile time. Requests evaluate expressions, conditions, loops, components and slots.
- **Router.** File-based routes support static pages, dynamic parameters, catch-all parameters and a custom 404. Rust applications can add data loaders and Axum API handlers.
- **Browser runtime.** Rust compiles local state and its bindings into a compact program. WebAssembly updates the affected DOM nodes. The shared motion engine handles page transitions and component reveals with configurable effects, timing, and reduced-motion support.
- **Development.** The Rust CLI recompiles changed projects in the background and serves the latest valid snapshot.
- **darkrib.** The HTML component kit combines browser-native controls, local reactive state, responsive examples, and a shared theme.

See [native framework documentation](docs/native.md) and [the darkrib design system](DESIGN.md).

## Request-time SSR benchmark

In the latest local benchmark rendering the same dynamic item page and five list rows, **Ribbath served 2,517 requests/s** and **Next.js 16.5.0 served 546 requests/s**. The median p95 was **14.78 ms** and **24.76 ms**, respectively.

Each trial used eight concurrent clients and 1,200 measured requests after 160 warm-up requests. The charts show all five trials on the same Ryzen 5 5600 machine. Ribbath's throughput ranged from 1,089 to 3,106 requests/s across those runs.

![Requests per second across five trials for Ribbath and Next.js. Higher is better.](docs/screens/ssr-requestsPerSecond-tr.png)

![95th-percentile response time in milliseconds across the same five trials. Lower is better.](docs/screens/ssr-p95Ms-tr.png)

Both servers rendered the same main content. Ribbath returned 386 bytes of uncompressed HTML and Next.js returned 6,223 bytes. The timings include receiving the full response body. See the [raw trial data](bench/results/windows-ssr-islands.json), [reproduction commands](bench/README.md), and [browser performance measurements](docs/performance-audit.md).

The native server transfers about **26.6 KiB** for reactive controls or **49.1 KiB** with client navigation enabled. These measurements include gzip-compressed WebAssembly, the browser bridge, and the module loader. HTML-only pages with client navigation disabled download no browser runtime.

## Project status

| Capability | Rust framework | JavaScript CLI |
| --- | --- | --- |
| Local interactivity | Integer state, button actions, and bindings for text, disabled state, visibility, and disclosure | JavaScript state and general-purpose client expressions |
| Async template blocks | Unavailable | `{#await}` blocks |
| Motion | Built-in enter and exit effects | Enter and exit transitions, keyed-list motion, and custom JavaScript keyframes |

See the [native motion guide](docs/native.md#component-motion) and the [JavaScript guide](docs/legacy-framework.md) for examples.

```sh
cargo test --workspace --locked
npm test
```

[MIT License](LICENSE)
