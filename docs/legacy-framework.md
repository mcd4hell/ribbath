# Ribbath

**A compiled web language and framework with no virtual DOM.**  
Components in `.rib` files compile to direct DOM instructions. The compiler assigns dependency bits to state and uses them to update the affected DOM nodes directly.

It ships with **darkrib**, an OLED-dark, iOS-style utility CSS framework that uses familiar class names, and **ribbath/mat**, a dependency-free numerical core for linear systems, roots, ODEs and compiled math expressions.

```
npm install
npm run dev      # http://localhost:3000 (the ornek/ project)
```

**Live demo:** https://mcd4hell.github.io/ribbath/ — the example site, pre-rendered and served as static files with no server.

![Ribbath home](screens/home-desktop.png)

## Why it is fast

- **Compile-time reactivity.** The compiler knows which expressions read which variables. A variable change flips a bit; only the dependent nodes run.
- **No virtual DOM.** There is no tree to build and diff on every update.
- **Small runtime.** ~8.8 KiB gzipped for the production runtime, router and animation engine. The development error overlay loads only when needed.
- **Intent-based prefetch.** Route modules and loader data can start loading on hover, touch or keyboard focus.
- **Keyed lists.** Reordering moves existing DOM nodes instead of recreating them.
- **Native core.** The template parser and CSS scoper also exist as a Rust crate (`rust/rib-core`) with byte-identical output, verified against the JavaScript implementation in CI.
- **Built-in numerics.** `ribbath/mat` solves systems and integrates ODEs on typed arrays, and compiles math expressions to single JS functions — no interpreter in the hot loop.

[Performance and UI audit](performance-audit.md)

## Commands

| Command | |
|---|---|
| `rib gelistir [dir]` · `rib dev` | dev server with live reload and SSR |
| `rib derle [dir]` · `rib build` | production build into `dist/` |
| `rib baslat [dir]` · `rib start` | production server: `dist/` + SSR + `api/` |
| `rib yeni <dir>` · `rib new` | new project from the example |

Add `--port=4000` to change the port and `--taban=/ribbath` to serve the app from a sub-path (see [Deploying under a sub-path](#deploying-under-a-sub-path)).

## Deploying under a sub-path

Static hosting often puts a site under a prefix — GitHub Pages serves a project at `/<repo>/`. Set `taban` (base path) in `rib.config.js` or pass `--taban`:

```
node bin/rib.js derle ornek --taban=/ribbath
```

The build then prefixes every asset, import map entry and pre-rendered `href`/`src`, and emits `globalThis.__ribTaban` so the router strips the prefix from `location` (so `$konum.pathname` stays `/mat`, like Next.js `basePath`). No server needed — `test/dist-statik.mjs` proves the output runs from a plain file server, with and without a prefix:

```
node test/dist-statik.mjs                 # root
$env:TABAN='/ribbath'; node test/dist-statik.mjs   # sub-path
```

## Project structure

```
rib.config.js
sayfalar/        routes: index.rib → /, blog/[id].rib → /blog/:id, _duzen.rib → layout
bilesenler/      components, imported by relative path
lib/             plain ES modules (stores, helpers)
api/             server endpoints: api/saat.js → /api/saat
```

## Syntax

| Syntax | Meaning |
|---|---|
| `{ifade}` | escaped interpolation |
| `{@html metin}` | raw HTML — **never with untrusted input** |
| `{@const ad = ifade}` | block-scoped value, recomputed when its dependencies change |
| `{#if a}{:else if b}{:else}{/if}` | conditional |
| `{#each liste as oge, i}{:else}{/each}` | loop (`(oge.id)` makes it keyed) |
| `{#await p}{:then v}{:catch e}{/await}` | promise states |
| `<slot/>`, `<slot name="x"/>` | children |
| `on:click={fn}` | event (`|preventDefault`, `|stopPropagation`, `|once`, `|capture`, `|self`) |
| `bind:value`, `bind:checked`, `bind:group`, `bind:this` | two-way binding |
| `class:aktif={kosul}` | conditional class |
| `use:aksiyon={param}` | Svelte-style action: `fn(node, param) → { update?, destroy? }` |
| `transition:ad={p}`, `in:ad`, `out:ad` | enter/leave transitions: `fade`, `slide`, `fly`, `scale`, `blur`, `reveal`, or a custom keyframe function |
| `animate:flip={p}` | configurable FLIP animation for an element in a keyed `{#each}` |

**Reactivity rule:** an update is triggered by an assignment. `liste.push(x)` does not refresh the screen; `liste = [...liste, x]` does.

[Animation engine and page transitions](motion.md)

## Components

The example ships a small, dependency-free component set written in `.rib`:

| Component | What it does |
|---|---|
| `Card` | surface with header, body slot and tone class |
| `Tabs` | segmented control, emits `change` |
| `Accordion` | one open panel, animated |
| `Sheet` | bottom sheet dialog, closes on Escape |
| `Avatar` | image or initials |
| `Badge` | inline label |
| `Skeleton` | pulsing placeholder |
| `EmptyState` | centered placeholder with an action slot |

The example `/bilesenler` page also demonstrates the `darkrib` ios-* primitives in English: buttons, badges, cards, switches, radio/checkbox groups, inputs, textarea, slider, progress, spinner, list patterns, search, alert and sheet.

```svelte
<script>
  import Card from '../bilesenler/Card.rib';
  import Badge from '../bilesenler/Badge.rib';
</script>

<Card title="Deploys" subtitle="Last 24 hours">
  <Badge text="Stable" tone="bg-green text-black" />
</Card>
```

![UI kit](screens/ui-desktop.png)

## darkrib & Liquid Glass

Set `darkrib: true` in `rib.config.js` and Ribbath generates utility/component CSS for the classes you use. The UI is OLED-dark and iOS-styled.

`.liquid` applies a real iOS 26-style glass refraction: the runtime measures each element and generates an SVG displacement map (`feDisplacementMap` + chromatic aberration), applied through `backdrop-filter: url(...)`. It updates on resize via `ResizeObserver` and falls back to blur where `backdrop-filter: url()` is unsupported. A `.dr-aurora` ambient layer sits behind content so the glass has color to refract.

Tunable via data attributes: `data-lg-depth`, `data-lg-strength`, `data-lg-cab`, `data-lg-blur`, `data-lg-saturate`, `data-lg-brightness`. The runtime also exports `liquid(node, options)`.

## API

English names are the primary surface; the Turkish names remain as aliases.

```js
import { title, browser, writable, readable, derived, get, onMount, onDestroy, tick, createEventDispatcher } from 'ribbath';
import { location, navigate } from 'ribbath/router';
```

| English | Turkish alias | |
|---|---|---|
| `title(text)` | `baslik` | sets `document.title` (SSR-safe) |
| `browser` | `tarayici` | `true` in the browser |
| `writable(v, start)` | `yazilabilir` | store |
| `readable(v, start)` | `okunabilir` | store |
| `derived(store, fn)` | `turetilmis` | derived store |
| `get(store)` | `al` | current value |
| `createEventDispatcher()` | `olayYayici` | component events |
| `location` | `konum` | current URL store |
| `navigate(href)` | `git` | client-side navigation |

## Server rendering

- Pages are pre-rendered at build time; `rib baslat` serves them with SSR.
- `<script context="sunucu">` runs only on the server (loaders, secrets).
- `api/` files become endpoints; `fetch('/api/x')` works from components.
- The client re-renders the SSR HTML in the same frame, so there is no flash.

## Math engine

`ribbath/mat` is a numerical core that ships with the language — zero dependencies, the same code in Node and the browser, built on `Float64Array`.

```rib
<script>
  import { matris, coz, kok, ode, ifade, kalinti } from 'ribbath/mat';

  // Linear systems: A·x = b (Gaussian elimination, partial pivoting)
  const A = matris(3, 3, (i, j) => (i === j ? 2 : 1));
  const x = coz(A, Float64Array.from([1, 2, 3]));

  // Root finding (Newton, numeric derivative by default)
  const r = kok((v) => v * v * v - v - 2, 1);      // → 1.5213797068…

  // ODEs (classic 4th-order Runge–Kutta), scalar or system
  const { y } = ode((t, v) => v, 0, 1, 1, 100);    // y(1) ≈ e

  // Expression compiler: parsed, constant-folded, compiled to one JS function
  const f = ifade('sin(x) * exp(-x/8) + x/4');     // 2x, ^, sin/cos/exp/ln… all work
  f(2);
</script>
```

| English | Turkish alias | |
|---|---|---|
| `matrix(n, m, fill)` | `matris` | row-major `Float64Array` matrix |
| `fromArrays(rows)` | `matrisDan` | build from nested arrays |
| `solve(A, b)` | `coz` | `A·x = b`, partial pivoting |
| `lu(A)` / `luSolve(f, b)` | `lu` / `luCoz` | factor once, solve many right-hand sides |
| `determinant(A)` / `inv(A)` | `determinant` / `ters` | via LU |
| `mul`, `add`, `sub`, `scale`, `transpose`, `trace` | `carp`, `topla`, `cikar`, `skaler`, `transpoze`, `iz` | matrix operators |
| `root(f, x0)` | `kok` | Newton's method |
| `ode(f, t0, t1, y0, steps)` | `ode` | RK4, scalar or system |
| `expression(src)` | `ifade` | compiling expression engine |
| `sample(fn, n, a, b)` / `bench(fn, n)` | `degerler` / `olc` | evaluation & timing |
| `residual(A, x, b)` / `norm(v)` / `dot(a,b)` | `kalinti` / `norm` / `nokta` | accuracy helpers |

The expression parser accepts only a fixed grammar (numbers, `x t y n`, a whitelist of math functions, `+ - * / ^`, parentheses, implicit multiplication), so a string can never be executed as arbitrary code.

Measured on this machine (`/mat` page and `test/mat.test.js`):

| Workload | Time |
|---|---|
| 256×256 system solve | ~13 ms (residual 9×10⁻¹⁶) |
| 512×512 system solve | ~70 ms |
| 300×300 × 300×300 multiply | ~45 ms |
| 1,000,000 compiled expression evals | ~40 ms |

The compiler folds constants and emits a single JS expression, so the hot loop has no interpreter — the compiled function runs within a few percent of hand-written JavaScript. `/mat` measures all of this live in your browser.

## Rust core

`rust/rib-core` is a native, memory-safe implementation of the template parser and the CSS scoper. It produces the **same AST and the same CSS** as the JavaScript implementation, checked on every run:

```
cd rust/rib-core && cargo test          # parity tests
node test/rust-cross-check.mjs          # 98 checks, 0 differences
```

It is a separate crate and CLI (`parse-template`, `split-source`, `scope-css`, `bench`), not yet linked into the JS build pipeline — see the honest performance note in [`rust/rib-core/README.md`](../rust/rib-core/README.md).

## Auth

Full register + login in the example app (`ornek/lib/auth.js`, `/giris`, `/kayit`): validation (email format, password length, confirm), login (`{ ok, error }`), logout and session restore on mount (`yukle`). Registered credentials are kept in localStorage (demo hash).

## npm packages & bundler

Any npm package can be imported directly in a component script:

```rib
<script>
  import { parse } from 'acorn';
  export function parseCode(src) { return parse(src, { ecmaVersion: 'latest' }); }
</script>
```

`rib build` and `rib dev` bundle any module that contains a bare import with **esbuild**: `node_modules` is resolved and the result is minified into a single ESM file, so the Next.js-style `npm install` → `import` flow works without a browser import map.

`ribbath` / `ribbath/*` / `/_rib/*` are deliberately left **external**: the runtime is never inlined into a bundled file, so the import map resolves one single instance. That keeps stores from being duplicated and the bundle small.

## Environment variables

`.env`, `.env.local`, `.env.<mode>` and `.env.<mode>.local` files are loaded (in that order, later files overriding earlier ones) by both `rib dev` and `rib build`:

```bash
# .env
RIB_SITE_NAME=Ribbath
RIB_VERSION=0.1.0
SECRET_KEY=this-value-never-reaches-the-browser
```

```rib
<script>
  const name = import.meta.env.RIB_SITE_NAME; // inlined at build time
  const key = process.env.SECRET_KEY;        // server blocks only
</script>
```

- Only values prefixed with **`RIB_`** are inlined into the client; everything else stays in the server's `process.env`.
- `import.meta.env.MODE` / `DEV` / `PROD` are defined automatically.
- Values are frozen at build time; editing `.env` makes the dev server rebuild.

## Dev error overlay

In `rib dev`, a page that fails to compile or throws at runtime shows a Next.js-style error overlay: the message, the stack trace, and `Esc` to dismiss. It lives inside a Shadow DOM so page CSS cannot leak in, and it is not shipped in `rib build` / `rib start`.

## Known limits

- No true hydration: the client rebuilds the SSR HTML in the same frame.
- Full reload in dev, no HMR.
- `animate:` is list-level (FLIP), not per-element.
- The Rust core is not in-process (no napi-rs/WASM binding yet).

## Tests

```
npm test                                  # compiler + math + darkrib
node test/e2e.mjs http://localhost:3000   # browser test (Chrome/Edge)
npm run test:overlay                      # dev error overlay (Chrome/Edge)
npm run test:mat                          # math engine only
node test/screenshots.mjs                 # regenerate docs/screens
```

## Screenshots

| | |
|---|---|
| ![Board](screens/board-desktop.png) | ![Mobile](screens/home-mobile.png) |
| ![Math engine](screens/mat-desktop.png) | ![Components](screens/components-desktop.png) |

Generated by `node test/screenshots.mjs` against the example project.

## License

MIT — see [LICENSE](../LICENSE).
