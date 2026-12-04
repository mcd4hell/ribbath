# Ribbath görünürlük taslakları (onay bekliyor — hiçbiri otomatik gönderilmedi)

Her metin dürüst ölçülmüş sayılarla ve yeniden üretilebilir kıyaslamayla yazıldı.
Makine: bu Windows PC, tek iş yükü (istek-zamanlı SSR). Değiştirip silebilirsin.

---

## 1) Hacker News — "Show HN" (en yüksek etkileşim şansı)

**Başlık:** Show HN: Ribbath – A Rust web framework with a WASM browser runtime

**Metin:**

I've been building Ribbath, a Rust-native web framework. Templates are `.rib` files
compiled to render instructions — no virtual DOM. The part I'm most happy with is the
browser runtime: component state and bindings compile down to a small WebAssembly
program that patches exactly the affected DOM nodes, and a shared motion engine handles
page transitions and disclosures (with reduced-motion support).

Some measured numbers from my machine (fixtures and protocol in the repo, honest
single-workload comparison):

- Request-time SSR of the same dynamic page: Ribbath 2,517 req/s vs Next.js 16.5.0 at
  546 req/s; median p95 14.78 ms vs 24.76 ms.
- The browser runtime ships ~26.6 KiB gzipped for reactive controls (49.1 KiB with
  client navigation). HTML-only pages with navigation disabled ship zero runtime.

Live demos (static exports on GitHub Pages):
- Native framework: https://mcd4hell.github.io/ribbath/native/
- Legacy JS toolchain example: https://mcd4hell.github.io/ribbath/

Repo: https://github.com/mcd4hell/ribbath — MIT. It also includes darkrib, an
OLED-dark iOS-style component kit, and a benchmark suite you can rerun yourself.

Current limits, to be upfront: the native browser runtime supports local integers,
button actions, computed text, visibility and disclosure state; async template blocks
and general client expressions still go through the legacy JS toolchain (docs in the
repo). Happy to answer anything.

---

## 2) Reddit — r/rust

**Başlık:** Ribbath: a Rust web framework with a WASM browser runtime and no virtual DOM — first public release

**Metin:** (HN metninin aynısı, ilk cümleyi şöyle değiştir:)

Been building this in public for a while; the native stack is now stable enough to
share. ...

Ayrıca sorun: "Would love feedback on the axum server design and the wasm-bindgen
runtime split (state/motion/navigation bundles)."

---

## 3) Reddit — r/webdev

**Başlık:** I built a web framework where templates compile to render instructions and the browser runtime is WebAssembly

**Metin:** (daha az Rust jargonu, daha çok sonuç odaklı:)

- no virtual DOM, no hydration for the pages that need interactivity — a ~27 KiB
  (gzipped) WASM program updates the DOM
- file-based routing, static export with a base-path flag (works on GitHub Pages)
- honest benchmark vs Next.js on the same machine, with reproduction steps
- live demos + MIT repo

---

## 4) Kısa versiyon (Twitter/X, Discord, LinkedIn)

Ribbath: Rust web framework, .rib templates, WASM browser runtime (no vDOM).
2,517 req/s SSR vs Next.js' 546 on my machine — reproducible benchmark in the repo.
Live: https://mcd4hell.github.io/ribbath/native/ · Code: https://github.com/mcd4hell/ribbath

---

## 5) Açık kaynak listeleri (submit edilebilecek yerler)

- github.com/trending — dokunulamaz, kendiliğinden
- **LibHunt** / **Awesome Rust** (rust-unofficial/awesome-rust PR — "Web programming"
  bölümü) — PR olarak gönderilebilir
- **Awesome WebAssembly** (mbasso/awesome-wasm) PR
- **Hacker News** (Show HN) + **Lobsters** (rust etiketi)
- r/rust "What are you working on" aylık konusu (düşük riskli ilk adım)

## Gönderim sırası önerisi

1. r/rust aylık "What are you working on" konusuna yorum (en düşük risk, geri bildirim toplar)
2. Show HN (Salı-Perşembe sabahı ABD saatiyle)
3. Feedback'ten sonra awesome-rust PR'ı
4. r/webdev + r/rust tam konu
