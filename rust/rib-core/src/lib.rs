//! Ribbath dil çekirdeği — Rust altyapısı.
//!
//! - `parse`, `css`: JS derleyicisi ile birebir pariteli ayrıştırıcı ve CSS kapsamlayıcı.
//! - `escape`: SWAR 8-byte hızlı HTML kaçış motoru.
//! - `expr`: Pratt ifade derleyicisi (operatörler, null-coalesce, ternary, filtreler).
//! - `render`: IR derleyicisi, named slots, `{@const}`, WASM adacıkları ve streaming `{#await}`.
//! - `codegen`: Tip-güvenli, `serde_json::Value`'suz AOT Rust kod üreticisi.

pub mod codegen;
pub mod css;
pub mod escape;
pub mod expr;
pub mod parse;
pub mod render;
