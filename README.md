# Ribbath

Ribbath is a Rust-native web framework for file-based routing, server-rendered `.rib` templates, and static exports. **darkrib** is its component kit, with light and dark themes and self-hosted Montserrat.

**Live demos:** [native framework demo](https://mcd4hell.github.io/ribbath/native/) (this repository, deployed from the static export) · [legacy JavaScript toolchain example](https://mcd4hell.github.io/ribbath/)

## Quick start

Use a current stable Rust toolchain. The native framework and example do not require Node.js.

```sh
cargo run --locked -p rib-web -- dev native-demo
```

The demo includes form validation, reactive steppers, notices, disclosures, theme controls, and a request-time route. [Open the example](http://127.0.0.1:3100/) or [try the reactive controls](http://127.0.0.1:3100/ui#reactivity).

![darkrib UI kit in light mode](docs/screens/native-kit-light.png)

[View the dark theme](docs/screens/native-kit-dark.png)

```sh
cargo run --locked -p rib-web -- check native-demo
cargo run --locked --release -p rib-web -- start native-demo
cargo run --locked --release -p rib-web -- build native-demo --base /ribbath
```

The build writes HTML and public assets to `native-demo/dist/`. The `--base` option is for hosts that mount the site under a prefix.

## How it works

- **Compiler.** The Rust parser and CSS scoper lower `.rib` templates to render instructions. Static HTML is assembled at compile time. Requests evaluate expressions, conditions, loops, components and slots.
- **Router.** File-based routes support static pages, dynamic parameters, catch-all parameters and a custom 404. Rust applications can add data loaders and Axum API handlers.
- **Browser runtime.** Rust compiles local state and its bindings into a compact program. WebAssembly updates the affected DOM nodes. The shared motion engine handles page transitions and component reveals with configurable effects, timing, and reduced-motion support.
- **Development.** The Rust CLI recompiles changed projects in the background and serves the latest valid snapshot.
- **darkrib.** The HTML component kit combines browser-native controls, local reactive state, responsive examples, and a shared theme.

See [native framework documentation](docs/native.md) and [the darkrib design system](DESIGN.md).

### Compiler example

In this template, the compiler merges literal HTML into two `Static` instructions around one `Expr`. On each request, the renderer copies the two static fragments and evaluates and HTML-escapes `user.name`.

![A .rib template alongside its Static, Expr, and Static render instructions](docs/screens/rib-render-instructions.svg)

## Request-time SSR benchmark

In the latest local benchmark rendering the same dynamic item page and five list rows, **Ribbath served 2,517 requests/s** and **Next.js 16.5.0 served 546 requests/s**. The median p95 was **14.78 ms** and **24.76 ms**, respectively.

That result is for the measured server-rendering workload. See [the fixtures, protocol and reproduction commands](bench/README.md) and [the performance and UI audit](docs/performance-audit.md).

The native server transfers about **26.6 KiB** for reactive controls or **49.1 KiB** with client navigation enabled. These measurements include gzip-compressed WebAssembly, the browser bridge, and the module loader. HTML-only pages with client navigation disabled download no browser runtime.

## Project status

The native browser runtime supports local integers, button actions, computed text, visibility, and accessible disclosure state. See the [native motion guide](docs/native.md#component-motion) for reusable enter and exit effects. Async template blocks, general-purpose client expressions, keyed-list motion, and custom JavaScript keyframes remain available through the [legacy toolchain](docs/legacy-framework.md).

```sh
cargo test --workspace --locked
npm test
```

[MIT License](LICENSE)
