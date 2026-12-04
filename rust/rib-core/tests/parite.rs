//! JS `parseTemplate` / `scopeCss` / `splitSource` ile parite testleri.
//! (Kapsamlı karşılaştırma: test/rust-cross-check.mjs)

use rib_core::css::scope_css;
use rib_core::parse::{parse_template_json, split_source};

#[test]
fn split_source_script_style() {
    let s = split_source("<script>let a=1;</script><p>x</p><style>p{x:y}</style>");
    assert_eq!(s.script, "let a=1;");
    assert_eq!(s.style, "p{x:y}");
    assert!(s.template.trim_end().ends_with("<p>x</p>"));
    assert!(!s.template.contains("<script"));
}

#[test]
fn server_script_context() {
    let s = split_source("<script context=\"sunucu\">x</script><p/>");
    assert_eq!(s.server_script, "x");
    assert!(s.script.is_empty());
}

#[test]
fn if_else_chain() {
    let v = parse_template_json("{#if a}<b>x</b>{:else if b}<i>y</i>{:else}<u>z</u>{/if}", None).unwrap();
    let s = v.to_string();
    assert!(s.contains("\"type\":\"If\""));
    assert!(s.contains("\"cond\":\"a\""));
    assert!(s.contains("\"cond\":\"b\""));
    assert!(s.contains("\"isElse\":true"));
}

#[test]
fn keyed_each() {
    let v = parse_template_json("{#each liste as o, i (o.id)}<li>{o.ad}</li>{:else}<p>bos</p>{/each}", None).unwrap();
    let s = v.to_string();
    assert!(s.contains("\"key\":\"o.id\""));
    assert!(s.contains("\"index\":\"i\""));
    assert!(s.contains("\"pattern\":\"o\""));
    assert!(s.contains("\"isElse\":true"));
}

#[test]
fn await_block() {
    let v = parse_template_json("{#await p}...{:then v}ok{:catch e}err{/await}", None).unwrap();
    let s = v.to_string();
    assert!(s.contains("\"kind\":\"pending\""));
    assert!(s.contains("\"kind\":\"then\""));
    assert!(s.contains("\"kind\":\"catch\""));
    assert!(s.contains("\"value\":\"v\""));
}

#[test]
fn attr_parts_and_entities() {
    let v = parse_template_json("<a href=\"/x/{id}\" title=\"a &amp; b\">t</a>", None).unwrap();
    let s = v.to_string();
    assert!(s.contains("\"s\":\"/x/\""));
    assert!(s.contains("\"e\":\"id\""));
    assert!(s.contains("a & b"));
}

#[test]
fn unicode_utf16_offsets() {
    // Türkçe karakterler UTF-16 ofsetlerini etkiler; JS ile aynı olmalı
    let v = parse_template_json("<p>İstanbul</p>{x}", None).unwrap();
    let s = v.to_string();
    // "İstanbul" 8 UTF-16 birim; `x` `{x}` içinde, konum 16 (JS ile aynı)
    assert!(s.contains("\"at\":16"), "{s}");
}

#[test]
fn scope_css_appends_class() {
    assert_eq!(scope_css("a:hover { color: red }", "rib-x"), "a.rib-x:hover{color: red}");
    assert_eq!(scope_css(":global(body) { margin: 0 }", "rib-x"), "body{margin: 0}");
    assert_eq!(scope_css("p { x: 1 }", "c"), "p.c{x: 1}");
    assert_eq!(
        scope_css("p::before { content: \"/* } ; */\"; } a[data-x=\"a:b,c\"] { color: red }", "rib-x"),
        "p.rib-x::before{content: \"/* } ; */\";}a[data-x=\"a:b,c\"].rib-x{color: red}"
    );
}

#[test]
fn unclosed_error_line_col() {
    let e = parse_template_json("<div>\n  {#if a}\n</div>", None).unwrap_err();
    // satır/sütun JS RibHatasi ile eşleşir
    assert_eq!(e.satir, 3);
    assert!(e.message().contains("kapatılmamış") || e.message().contains("Beklenmeyen"));
}

