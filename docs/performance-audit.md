# Performance and UI audit

## Native Rust framework

| Area | What changed | What was measured |
| --- | --- | --- |
| Request-time HTML | The server compiles templates during project load, reuses the compiled instructions on every request, and resolves file-based routes with a router built during startup. | The [local SSR benchmark](../bench/README.md) compares one dynamic item page with Next.js using paired runs and identical request data. |
| Assets | The native server holds asset bytes in a project snapshot. It precompresses browser artifacts and uses a separate ETag for each encoding. | The browser assets transfer 27,221 bytes for reactivity alone or 50,320 bytes with client navigation. Both totals include the 122-byte module loader and were measured using gzip negotiation on the release server. |
| Browser startup | The compiler emits initial HTML and a program only for interactive islands. The browser attaches to the existing DOM. Projects using only server rendering and static export can omit the browser runtime. | Chromium tests verify that a binding unrelated to a state change retains its original text node. |
| Navigation | Marked links can replace the page outlet while retaining the shared header. Newer requests cancel pending navigations and late responses cannot replace the current page. | Chromium runs on the release server and the prefixed static export cover history, focus, theme persistence, and both motion preferences. |
| Component gallery | darkrib includes a keyboard-focusable light and dark UI with self-hosted Montserrat. The worker controls wrap at narrow widths. | The browser suite checks for horizontal overflow at 320 px. |

The SSR benchmark covers one route on a local Windows machine. Browser input latency, larger route trees, concurrent data loaders, cold production startup, and end-to-end comparisons under network throttling have no native benchmark yet.

## Legacy JavaScript framework

The comparison used GitHub revision `c331f9b` and the example project on `codex/performance-ui`. The largest costs came from SVG glass filters, multiple fonts, and benchmarks the math demo ran on the main thread during startup.

Measurements preceded the shared motion engine. With the engine included, the legacy runtime, router, and motion module total about 8.8 KiB gzipped. [Legacy motion engine](motion.md)

### Measurements

The tests used Windows, Node 26.5.0, and the local production server. Headless Edge used a 390 × 844 viewport, 4× CPU slowdown, and a cold browser cache. The results report the median of seven home loads and five math loads. Transfer sizes include compressed HTML and subresources. Blocking time sums the portion of tasks beyond 50 ms in the first roughly 1.8 seconds. The build medians come from nine paired runs.

| Metric | `c331f9b` | Updated example |
| --- | ---: | ---: |
| Runtime and router, gzip | 8.50 KiB | 7.17 KiB |
| Example project build | 326 ms | 314 ms |
| Home transfer | 61,897 B | 53,212 B |
| Home requests excluding HTML | 16 | 12 |
| Home LCP | 168 ms | 160 ms |
| Home blocking time | 45 ms | 0 ms |
| Home SVG glass filters | 7 | 0 |
| Home font requests | 4 | 1 |
| Math transfer | 71,624 B | 61,372 B |
| Math LCP | 152 ms | 200 ms |
| Math blocking time | 412 ms | 13 ms |
| Math SVG glass filters | 2 | 0 |

The runtime and router shrank by 1,358 compressed bytes. The math page’s main thread cleared earlier while median LCP increased by 48 ms.

### System findings

| Layer | Findings and changes |
| --- | --- |
| Compiler | Templates compile to direct DOM instructions and separate SSR modules. The compiler clones static subtrees and tracks reactivity with a dependency mask. Projects beyond 31 state variables share the final bit. Independent esbuild jobs run in groups of up to 16. The dev error overlay loads on demand. |
| Browser | Hover, touch, and keyboard focus now prefetch links. The previous visibility observer repeatedly scanned links and used an event target that prevented route loading. Navigation reuses pending module requests and retries failures. |
| SSR and static output | Concurrent requests could overwrite shared page titles and active routes. The load order now scopes those values to the request. Route regular expressions are reused. The home clock starts fetching after a user action. |
| Math | Startup used to solve a 256 × 256 system and evaluate a million expressions twice. Both move behind a user action. The example compares compiled expression evaluation with equivalent handwritten JavaScript. |
| UI | The home page moved the working counter and its source closer to the top. Shared navigation uses two rows on narrow screens. Checks covered 320, 390, 768, and 1280 px. |
| Type | One self-hosted 400–700 Montserrat WOFF2 covers standard English and Turkish characters. Other characters fall back to the system font. Root and `/ribbath` exports were checked. [Montserrat](https://fonts.google.com/specimen/Montserrat) · [Font license](../ornek/genel/fonts/OFL-Montserrat.txt) |

Remaining legacy costs include rebuilding the initial SSR DOM, synchronous asset I/O and compression on requests, full development recompiles, main-thread math after a button click, and loader data kept for the lifetime of the browser tab. The native runtime reuses the initial DOM for its supported island bindings and keeps precompressed browser assets in the project snapshot.
