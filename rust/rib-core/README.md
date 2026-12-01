# rib-core (Rust altyapısı)

Ribbath derleyicisinin **Rust karşılığı**. `src/compiler/parse.js` ve `src/compiler/css.js`'in
birebir (byte-byte aynı çıktı üreten) Rust uygulaması; native, Node.js gerektirmeyen,
hafıza-güvenli bir çekirdek.

## Derleme

```sh
cd rust/rib-core
cargo build --release      # target/release/rib-core
cargo test                 # birim testleri
```

## CLI

```sh
rib-core parse-template <dosya|->   # şablon AST'ı JSON olarak
rib-core split-source   <dosya|->   # <script>/<style> ayrımı JSON
rib-core scope-css <dosya|-> <cls>  # bileşen CSS'i kapsamla
rib-core bench <dosya> [n]          # n kez ayrıştırıp µs/çağrı raporla
```

## Kütüphane

```rust
use rib_core::parse::{parse_template_json, split_source, decode_entities};
use rib_core::css::scope_css;
```

## JS parite kanıtı

```sh
node test/rust-cross-check.mjs      # 68 kontrol: JS vs Rust çıktısı
```

JS `parseTemplate` UTF-16 kod birimleri ve döngüsel `owner` kullanır; Rust sürümü `at`
konumlarını UTF-16'da üretir, `owner`'ı arena indeksine tutar, JSON'a `owner` yazmaz.

## Performans notu (ölçülen, iddia değil)

Bu küçük bir ayrıştırıcı; **V8 (Node) `parseTemplate`'i zaten hızlı**. Ölçüm (Node 26, release,
3550-karakter şablon, 5000×):

| | µs/çağrı |
|---|---|
| JS `parseTemplate` (Node, in-process) | ~63 |
| Rust `parse_template_arena` (in-process) | ~83 |

CLI olarak tek seferlik çağrıldığında process başlangıcı (~50 ms) baskın olur.
Rust çekirdeğin kazancı **ham hız değil**: doğruluk paritesi, native/portable dağıtım,
Node.js/acorn bağımlılığı olmadan şablon ayrıştırma, hafıza güvenliği. Ribbath'ın
hız iddiası zaten çalışma zamanında (sanal DOM yok, ~4.5 KB, derleme-zamanı reaktivite).
Gerçek bir Rust hız üstünlüğü için çekirdeğin `napi-rs`/WASM ile süreç-içi bağlanması gerekir.
