# Request-time SSR benchmark

Both fixtures serve the same item heading and five list rows at `/item/[id]`. The harness verifies the main HTML, keeps HTTP compression off, and drives each production server with the same Node process. It measures five independent trials, alternating order. Each trial starts a new server, warms it with 160 requests, and measures 1,200 requests from eight concurrent workers.

```sh
cargo build --locked --release -p rib-web
npm ci --prefix bench/next
npm run build --prefix bench/next
node bench/ssr.mjs
```

The Next.js fixture explicitly enables [request-time rendering](https://nextjs.org/docs/app/api-reference/file-conventions/route-segment-config#dynamic) for its App Router page. Next.js emits its normal framework payload. Measurements apply to this dynamic SSR workload. Static caching, interactivity, and browser rendering have separate performance characteristics.

## Recorded runs

Windows 11 (build 26200), AMD Ryzen 5 5600, Rust 1.100.0, Node.js 26.5.0 and Next.js 16.5.0. Values are medians across five trials. The latency column is the median of the trials’ p95 values.

| Run | Framework | Requests per second | p95 latency | Uncompressed HTML |
| --- | --- | ---: | ---: | ---: |
| After browser runtime integration | Ribbath Rust | 2,517 | 14.78 ms | 386 B |
| After browser runtime integration | Next.js 16.5.0 | 546 | 24.76 ms | 6,223 B |
| Initial native framework | Ribbath Rust | 3,274 | 5.70 ms | 386 B |
| Initial native framework | Next.js 16.5.0 | 486 | 27.13 ms | 6,223 B |

The same fixture used HTML-only rendering in both runs. The gap between runs shows local measurement variability. [Latest trials](results/windows-ssr-islands.json) · [Initial trials](results/windows-ssr.json)
