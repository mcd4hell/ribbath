#!/usr/bin/env node
// darkrib CLI: dosyaları tarar, kullanılan sınıflar için CSS üretir.
//   darkrib src -o stil.css [--izle] [--kucult] [--tint=#FF9F0A]
import fs from 'node:fs';
import path from 'node:path';
import { tara, olustur, kucult } from '../src/index.js';

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help') || args.includes('yardim')) {
  console.log(`darkrib — OLED koyu, iOS tarzı, Tailwind uyumlu utility CSS

Kullanım:
  darkrib <klasör|dosya...> -o <çıktı.css> [seçenekler]

Seçenekler:
  -o, --cikti <dosya>   çıktı dosyası (varsayılan: stdout)
  --izle, --watch       değişiklikte yeniden üret
  --kucult, --minify    CSS'i küçült
  --tint=<renk>         vurgu rengi (varsayılan: #0A84FF)
  --preflight=false     temel stilleri ekleme`);
  process.exit(0);
}

const girdiler = [];
let cikti = null, izle = false, kucuk = false, tint, pf = true;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-o' || a === '--cikti' || a === '--output') cikti = args[++i];
  else if (a === '--izle' || a === '--watch') izle = true;
  else if (a === '--kucult' || a === '--minify') kucuk = true;
  else if (a.startsWith('--tint=')) tint = a.slice(7);
  else if (a === '--preflight=false') pf = false;
  else girdiler.push(a);
}

const UZANTI = /\.(html?|rib|jsx?|tsx?|mjs|vue|svelte|astro|md|mdx|php)$/;
function dosyalar(p, out = []) {
  if (!fs.existsSync(p)) return out;
  const st = fs.statSync(p);
  if (st.isFile()) { if (UZANTI.test(p)) out.push(p); return out; }
  for (const e of fs.readdirSync(p)) {
    if (e.startsWith('.') || e === 'node_modules' || e === 'dist') continue;
    dosyalar(path.join(p, e), out);
  }
  return out;
}

function uret() {
  const t0 = performance.now();
  const kume = new Set();
  const liste = girdiler.flatMap((g) => dosyalar(g));
  for (const f of liste) tara(fs.readFileSync(f, 'utf8'), kume);
  let css = olustur(kume, { tint, preflight: pf });
  if (kucuk) css = kucult(css);
  if (cikti) {
    fs.mkdirSync(path.dirname(path.resolve(cikti)), { recursive: true });
    fs.writeFileSync(cikti, css);
    console.error(`[darkrib] ${liste.length} dosya → ${cikti} (${(Buffer.byteLength(css) / 1024).toFixed(1)} KB) ${(performance.now() - t0).toFixed(0)}ms`);
  } else process.stdout.write(css + '\n');
}

uret();
if (izle) {
  let z;
  for (const g of girdiler) {
    fs.watch(g, { recursive: true }, () => { clearTimeout(z); z = setTimeout(uret, 30); });
  }
  console.error('[darkrib] izleniyor...');
}
