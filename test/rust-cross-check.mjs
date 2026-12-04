// Rust `rib-core` ile JS derleyicisinin çıktısını karşılaştırır.
//   node test/rust-cross-check.mjs [RIB_CORE_YOLU]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseTemplate, splitSource } from '../src/compiler/parse.js';
import { scopeCss } from '../src/compiler/css.js';
import { ribFiles } from '../src/server/proje.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const BIN = process.argv[2] || process.env.RIB_CORE || path.join(ROOT, 'target/release/rib-core' + (process.platform === 'win32' ? '.exe' : ''));
if (!fs.existsSync(BIN)) { console.error('rib-core bulunamadı:', BIN); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rib-rust-'));
const tmpFile = path.join(tmp, 'in.txt');

function rust(args, input) {
  if (input !== undefined) { fs.writeFileSync(tmpFile, input); args = args.map((a) => (a === '-' ? tmpFile : a)); }
  return execFileSync(BIN, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// JS AST -> döngüsel `owner` kaldırılmış düz JSON (Rust çıktısıyla karşılaştırmak için)
function normalizeJs(node) {
  if (Array.isArray(node)) return node.map(normalizeJs);
  if (node && typeof node === 'object') {
    const o = {};
    for (const k of Object.keys(node)) {
      if (k === 'owner') continue;
      o[k] = normalizeJs(node[k]);
    }
    return o;
  }
  return node;
}

// anahtar sırasından bağımsız derin eşitlik
function deepEq(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a == null || b == null) return a === b;
  if (typeof a !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((x, i) => deepEq(x, b[i]));
  }
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  if (ka.length !== kb.length || !ka.every((k, i) => k === kb[i])) return false;
  return ka.every((k) => deepEq(a[k], b[k]));
}

let gecti = 0, kaldi = 0;
function check(ad, cond, extra) {
  if (cond) { gecti++; }
  else { kaldi++; console.log('✗', ad); if (extra) console.log('  ', String(extra).slice(0, 500)); }
}

// ---------------- korpus

const corpus = [];
const ORNEK = path.join(ROOT, 'ornek');


const SYN = [
  ['basit', '<div class="a" id="x">merhaba {ad}</div>'],
  ['if-each', '{#if a}<b>x</b>{:else if b}<i>y</i>{:else}<u>z</u>{/if}{#each liste as o, i (o.id)}<li>{o.ad} {i}</li>{:else}<p>boş</p>{/each}'],
  ['each-pattern', '{#each [[a,b],[c,d]] as [x, y], i}{x}:{y}:{i}{/each}'],
  ['await', '{#await p}<p>...</p>{:then v}<b>{v}</b>{:catch e}<i>{e.message}</i>{/await}'],
  ['await-then', '{#await p then v}{v}{/await}'],
  ['await-then-noval', '{#await p then}ok{/await}'],
  ['html', '{@html ham}'],
  ['animate', '{#each l as x (x.id)}<p animate:flip class:secili={x.a}>{x.ad}</p>{/each}'],
  ['const', '{#if a}{@const toplam = a + b}<b>{toplam}</b>{/if}{@const x = 1}{x}'],
  ['const-hata', '{@const 1x = 2}'],
  ['attr-parts', '<a href="/x/{id}?q={q}" title="a {b} c" disabled={d} class="k {aktif}">t</a>'],
  ['attr-expr', '<button on:click={() => n++} class:aktif={n > 0} bind:value={x}>t</button>'],
  ['slot', '<div><slot/></div><slot name="x"/>'],
  ['component', '<Bilesen a={1} b="s" on:degisti={f}><p>icerik</p></Bilesen>'],
  ['dotted-component', '<UI.Kart a="b"/>'],
  ['void', '<img src="x.png"><br><input type="text"><hr/>'],
  ['svg', '<svg viewBox="0 0 1 1"><path d="M0 0"/><circle cx="1"/></svg>'],
  ['comments', 'a<!-- yorum -->b<!--x-->c'],
  ['entities', '&amp;&lt;&gt;&quot;&apos;&nbsp;&copy;&#65;&#x41;&#X42;&bozuk;&#;'],
  ['ws', '  <div>\n   <span>x</span>\n   <b>y</b>\n  </div>  '],
  ['nested-blocks', '{#if a}{#each l as x}{#if x}{x}{/if}{/each}{/if}'],
  ['keyed-nested', '{#each l as {a, b}, i ((a + b))}{a}{/each}'],
  ['attr-brace', '<a title="x{y}z{#if}">t</a>'],
  ['unicode', '<p>Merhaba dünya İstanbul ığüşöç ünïcödé {ad}</p>'],
  ['unicode-attr', '<p title="ığüşöç" data-x="İstanbul">{şehir}</p>'],
  ['strings-in-expr', `{f('a}b', "c{d}e", \`g}h\`)}`],
  ['obj-expr', '{ {a: 1, b: {c: 2}}.b.c }'],
  ['textarea', '<textarea>{x}</textarea>'],
  ['style-tag-in-template', '<div><style>x</style></div>'], // not: splitSource stil kaldırır; parseTemplate'e ham verilir
  ['script', '<script>let a=1;</script><p>{a}</p>'], // parseTemplate'e ham (splitSource ayrı test edilir)
];
for (const [ad, src] of SYN) corpus.push(['synthetic:' + ad, src]);

// ---------------- parseTemplate karşılaştırma

for (const [ad, src] of corpus) {
  // parseTemplate'e şablonu ver; karşılaştırma için aynı stringi kullan
  const template = src; // parseTemplate doğrudan şablon alır
  let js, jsErr = null;
  try { js = normalizeJs(parseTemplate(template, 'X.rib')); } catch (e) { jsErr = e.message; }
  let rs = null, rsErr = null;
  try { rs = JSON.parse(rust(['parse-template', '-'], template)); } catch (e) { rsErr = String(e.stderr || e.message || e).trim(); }
  if (jsErr) {
    check(ad + ' (hata eşleşmesi)', !!rsErr, `JS hata: ${jsErr} | Rust hata yok: ${JSON.stringify(rs)?.slice(0, 200)}`);
    // mesaj birebir aynı mı?
    if (rsErr) check(ad + ' (hata mesajı)', normalizeMsg(rsErr).includes(normalizeMsg(jsErr)) || normalizeMsg(jsErr).includes(normalizeMsg(rsErr)), `JS: ${jsErr} || RS: ${rsErr}`);
  } else {
    check(ad + ' (AST)', deepEq(js, rs), `JS=${JSON.stringify(js)?.slice(0, 300)}\n   RS=${JSON.stringify(rs)?.slice(0, 300)}`);
  }
}

function normalizeMsg(m) { return String(m).replace(/^X\.rib:\d+:\d+\s*/, '').trim(); }

// gerçek .rib dosyaları: splitSource + parseTemplate zincirleme
for (const rel of ribFiles(ORNEK)) {
  const src = fs.readFileSync(path.join(ORNEK, rel), 'utf8');
  const jsTpl = splitSource(src).template;
  let js, rs;
  js = normalizeJs(parseTemplate(jsTpl, rel));
  rs = JSON.parse(rust(['parse-template', '-'], jsTpl));
  check(rel + ' (ornek AST)', deepEq(js, rs));
}

// ---------------- splitSource karşılaştırma

const SPLIT_SYN = [
  ['script+style', '<script>let a=1;</script><p>x</p><style>p{x:y}</style>'],
  ['server', '<script context="sunucu">export let x;</script><p/>'],
  ['server-quote', `<script context='sunucu'>x</script><p/>`],
  ['server-noquote', '<script context=sunucu>x</script><p/>'],
  ['server-space', '<script context = "sunucu">x</script><p/>'],
  ['two-scripts', '<script>a</script><script>b</script><p/>'],
  ['case', '<SCRIPT>a</SCRIPT><STYLE>x</STYLE><p/>'],
  ['script-attrs', '<script lang="ts" context="sunucu">x</script><p/>'],
  ['no-script', '<p>x</p>'],
];
for (const [ad, src] of SPLIT_SYN) {
  const js = splitSource(src);
  const rs = JSON.parse(rust(['split-source', '-'], src));
  check('splitSource:' + ad, deepEq(js, rs), `JS=${JSON.stringify(js)}\n   RS=${JSON.stringify(rs)}`);
}
for (const rel of ribFiles(ORNEK)) {
  const src = fs.readFileSync(path.join(ORNEK, rel), 'utf8');
  const js = splitSource(src);
  const rs = JSON.parse(rust(['split-source', '-'], src));
  check('splitSource:' + rel, deepEq(js, rs));
}

// ---------------- scopeCss karşılaştırma

const CSS_SYN = [
  ['basit', 'a:hover, ul > li { color: red }', 'rib-x'],
  ['global', ':global(body) { margin: 0 }', 'rib-x'],
  ['global-sel', ':global(.a .b) { x: y }', 'rib-x'],
  ['media', '@media (max-width: 1px) { p { x: y } }', 'rib-x'],
  ['keyframes', '@keyframes spin { to { transform: rotate(1turn) } }', 'rib-x'],
  ['fontface', '@font-face { font-family: X; src: url(x) }', 'rib-x'],
  ['comments', '/* yorum */ p { /*x*/ color: red }', 'rib-x'],
  ['multi', 'a, b { x: 1 }', 'rib-x'],
  ['pseudo', 'p::before { content: "" } a:focus-visible { x: 1 }', 'rib-x'],
  ['import', '@import url(x); p { y: z }', 'rib-x'],
  ['nested-paren', ':not(.a, .b) { x: 1 }', 'rib-x'],
  ['combinators', 'a > b + c ~ d { x: 1 }', 'rib-x'],
  ['quoted-tokens', 'p::before { content: "/* } ; */"; } a[data-x="a:b,c"] { color: red }', 'rib-x'],
];
for (const [ad, css, cls] of CSS_SYN) {
  const js = scopeCss(css, cls);
  const rs = rust(['scope-css', '-', cls], css).replace(/\n$/, '');
  check('scopeCss:' + ad, js === rs, `JS=${js}\n   RS=${rs}`);
}

console.log(`\nRust çapraz kontrol: ${gecti} geçti, ${kaldi} kaldı`);
process.exit(kaldi ? 1 : 0);


