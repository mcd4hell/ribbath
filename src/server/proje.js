// Proje yapısı, rota üretimi, SSR ve API işleme. Geliştirme ve üretim sunucusu ortak kullanır.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build as esbuildBuild } from 'esbuild';
import { compile, hasServerScript } from '../compiler/index.js';

export const PKG = path.resolve(fileURLToPath(import.meta.url), '../../..');

/** rib.config.js (isteğe bağlı) */
export async function loadConfig(root) {
  const file = ['rib.config.js', 'rib.config.mjs'].map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
  let user = {};
  if (file) user = (await import(pathToFileURL(file).href + `?t=${fs.statSync(file).mtimeMs}`)).default || {};
  return { baslik: 'Ribbath', dil: 'tr', darkrib: false, taban: '', ...user };
}

/** URL tabanını (basePath) istek yolundan ayıklar. */
export function stripTaban(pathname, taban) {
  taban = String(taban || '').replace(/\/+$/, '');
  if (!taban) return pathname;
  return pathname === taban || pathname.startsWith(taban + '/') ? pathname.slice(taban.length) || '/' : pathname;
}

const publicUrl = (p, taban) => (p?.startsWith('/') && !p.startsWith('//') && stripTaban(p, taban) === p ? taban + p : p);

/** darkrib CSS'i: projedeki tüm .rib/.js/.html dosyalarındaki sınıflardan üretilir */
export async function darkribCss(root, config, { minify = false, taban = '' } = {}) {
  const { tara, olustur, kucult } = await import('darkrib');
  const kume = new Set();
  const files = walkFiles(root, (p) => /\.(rib|m?js|html)$/.test(p) && !/rib\.config/.test(p));
  for (const f of files) tara(fs.readFileSync(f, 'utf8'), kume);
  const opts = typeof config.darkrib === 'object' ? config.darkrib : {};
  const font = opts.font?.yol ? { ...opts.font, yol: publicUrl(opts.font.yol, taban) } : opts.font;
  const css = olustur(kume, { ...opts, font });
  return minify ? kucult(css) : css;
}
export const RUNTIME_DIR = path.join(PKG, 'src/runtime');
const IGNORE = new Set(['node_modules', 'dist', '.rib', '.git', 'genel', 'api']);

export const posix = (p) => p.split(path.sep).join('/');

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm',
  '.xml': 'application/xml', '.pdf': 'application/pdf',
};

function walkFiles(dir, filter, out = [], skipIgnored = true) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || (skipIgnored && IGNORE.has(ent.name))) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, filter, out, skipIgnored);
    else if (filter(p)) out.push(p);
  }
  return out;
}

/** Projedeki tüm .rib dosyaları (kök göreli, posix). */
export const ribFiles = (root) => walkFiles(root, (p) => p.endsWith('.rib')).map((p) => posix(path.relative(root, p)));
/** İstemciye kopyalanacak düz JS modülleri. */
export const jsFiles = (root) =>
  walkFiles(root, (p) => /\.m?js$/.test(p) && !/rib\.config\.m?js$/.test(p)).map((p) => posix(path.relative(root, p)));

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pagePatterns = new WeakMap();

/** sayfalar/ klasörünü tarayıp rota tablosu çıkarır. */
export function scanPages(root) {
  const dir = path.join(root, 'sayfalar');
  const files = walkFiles(dir, (p) => p.endsWith('.rib'), [], false).map((p) => posix(path.relative(dir, p)));
  const pages = [];
  let layout = null, notFound = null, hata = null;
  for (const f of files) {
    const rel = 'sayfalar/' + f;
    if (f === '_duzen.rib') { layout = rel; continue; }
    if (f === '404.rib') { notFound = rel; continue; }
    if (f === 'hata.rib') { hata = rel; continue; }
    if (f.split('/').some((s) => s.startsWith('_'))) continue;
    const segs = f.replace(/\.rib$/, '').split('/');
    if (segs[segs.length - 1] === 'index') segs.pop();
    const keys = [];
    let score = [];
    const re = segs.map((s) => {
      let m;
      if ((m = /^\[\.\.\.(.+)\]$/.exec(s))) { keys.push(m[1]); score.push(0); return '/(.+)'; }
      if ((m = /^\[(.+)\]$/.exec(s))) { keys.push(m[1]); score.push(1); return '/([^/]+)'; }
      score.push(2);
      return '/' + escRe(s);
    }).join('');
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    pages.push({
      rel,
      route: '/' + segs.map((s) => s.replace(/^\[\.\.\.(.+)\]$/, '*$1').replace(/^\[(.+)\]$/, ':$1')).join('/'),
      re: re ? `^${re}/?$` : '^/$',
      keys,
      score,
      dynamic: keys.length > 0,
      sunucu: hasServerScript(src),
    });
  }
  // statik > dinamik > hepsini-yakala; eşitlikte daha uzun/özel olan önce
  pages.sort((a, b) => {
    for (let i = 0; i < Math.max(a.score.length, b.score.length); i++) {
      const x = a.score[i] ?? -1, y = b.score[i] ?? -1;
      if (x !== y) return y - x;
    }
    return 0;
  });
  return { pages, layout, notFound, hata };
}

/** İstemci için rota modülü (routes.js) üretir. url(rel) -> tarayıcı modül adresi */
export function routesModule({ pages, layout, notFound, hata }, url) {
  const imp = (rel) => `() => import(${JSON.stringify(url(rel))})`;
  const list = pages.map((p) => `  { re: /${p.re.replace(/\//g, '\\/')}/, k: ${JSON.stringify(p.keys)}, v: ${p.sunucu ? 1 : 0}, l: ${imp(p.rel)} }`);
  return `export default {\n sayfalar: [\n${list.join(',\n')}\n ],\n duzen: ${layout ? imp(layout) : 'null'},\n bulunamadi: ${notFound ? imp(notFound) : 'null'},\n hata: ${hata ? imp(hata) : 'null'}\n};\n`;
}

export function matchPage(pages, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { p = pathname; }
  for (const pg of pages) {
    let pattern = pagePatterns.get(pg);
    if (!pattern) { pattern = new RegExp(pg.re); pagePatterns.set(pg, pattern); }
    const m = pattern.exec(p);
    if (m) {
      const params = {};
      pg.keys.forEach((k, i) => (params[k] = m[i + 1]));
      return { page: pg, params };
    }
  }
  return null;
}

/** İstemci derlemesi. build=true ise .rib importları .rib.js olur. */
export function compileClient(root, rel, { build = false, taban = '' } = {}) {
  const src = fs.readFileSync(path.join(root, rel), 'utf8');
  const t = String(taban || '').replace(/\/+$/, '');
  return compile(src, {
    filename: rel,
    generate: 'dom',
    taban: t,
    resolveImport: (s) => (s === 'ribbath' ? `${t}/_rib/index.js` : s === 'ribbath/router' ? `${t}/_rib/router.js` : s === 'ribbath/mat' ? `${t}/_rib/mat.js` : build && s.endsWith('.rib') ? s + '.js' : s),
  }).js;
}

// Not: esbuild'de `ribbath`, `ribbath/*` ve `/_rib/*` bilerek external bırakılır. Böylece
// paketlenen modüller çalışma zamanını içine gömmez; tarayıcı import-map (veya kök URL)
// üzerinden TEK bir çalışma zamanı örneğine çözer ve store'lar iki kopya olmaz.

/** Bare (npm paketi) import içeriyor mu? (örn. from 'acorn', import('pkg'), import 'pkg')
 *  `ribbath` / `ribbath/*` import-map ile çözüldüğü için sayılmaz. */
export const hasBareImport = (js) => {
  for (const m of js.matchAll(/(?:from\s*|import\s*\(?\s*)["']([A-Za-z@][^"']*)["']/g)) {
    const s = m[1];
    if (s !== 'ribbath' && !s.startsWith('ribbath/')) return true;
  }
  return false;
};

/** .env dosyalarını yükler: .env, .env.local, .env.<mode>, .env.<mode>.local
 *  Yalnızca RIB_ önekli değerler tarayıcıya açılır; tümü sunucuda process.env'e yazılır. */
export function loadEnv(root, mode = 'development') {
  const env = {};
  for (const f of ['.env', '.env.local', `.env.${mode}`, `.env.${mode}.local`]) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) continue;
    for (const satir of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(satir);
      if (!m) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      else v = v.replace(/\s+#.*$/, '');
      env[m[1]] = v;
    }
  }
  const herkese = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('RIB_')) herkese[k] = v;
    if (process.env[k] === undefined) process.env[k] = v;
  }
  return herkese;
}

/** import.meta.env / process.env için esbuild define haritası */
export function envTanimlari(env = {}, { prod = false, processEnv = true } = {}) {
  const d = {
    // Tanımsız anahtarlar (`import.meta.env.YOK`) TypeError yerine undefined versin.
    'import.meta.env': '{}',
    'import.meta.env.MODE': JSON.stringify(prod ? 'production' : 'development'),
    'import.meta.env.DEV': String(!prod),
    'import.meta.env.PROD': String(prod),
  };
  if (processEnv) {
    d['process.env.NODE_ENV'] = JSON.stringify(prod ? 'production' : 'development');
  }
  for (const [k, v] of Object.entries(env)) {
    d[`import.meta.env.${k}`] = JSON.stringify(v);
    if (processEnv) d[`process.env.${k}`] = JSON.stringify(v);
  }
  return d;
}

/** Derlenmiş modüldeki import.meta.env / process.env referanslarını sabitlere çevirir.
 *  İstemci modunda `process` yoksa tanımsız anahtarlar ReferenceError vermesin diye
 *  küçük bir shim eklenir (Next.js'in webpack shim'i gibi). */
export async function envIleDerle(icerik, define) {
  if (!define || !/(import\.meta\.env|process\.env)/.test(icerik)) return icerik;
  const istemci = Object.prototype.hasOwnProperty.call(define, 'process.env.NODE_ENV');
  const shim = istemci && /process\.env/.test(icerik);
  const sonuc = await esbuildBuild({
    stdin: { contents: icerik, resolveDir: PKG, loader: 'js' },
    bundle: false,
    format: 'esm',
    write: false,
    minify: false,
    target: 'es2022',
    logLevel: 'silent',
    define,
    banner: shim ? { js: 'var process=(typeof globalThis!=="undefined"&&globalThis.process)||{env:{}};' } : undefined,
  });
  const out = sonuc.outputFiles && sonuc.outputFiles[0];
  return out ? out.text : icerik;
}

/**
 * İçeriği esbuild ile paketler: npm paketleri (bare import) + ribbath runtime + proje içi
 * modüller tek dosyaya gider, minifiye olur. resolveDir: iç içe importların çözümlendiği kısım.
 */
export async function esbuildIstemci(icerik, resolveDir, define = null) {
  const sonuc = await esbuildBuild({
    stdin: { contents: icerik, resolveDir, loader: 'js' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    minify: true,
    target: 'es2022',
    logLevel: 'silent',
    define: define || {},
    external: ['ribbath', 'ribbath/*', '/_rib/*'],
  });
  const out = sonuc.outputFiles && sonuc.outputFiles[0];
  if (!out || !out.text) throw new Error('esbuild paket çıktısı üretilemedi');
  return out.text;
}

/** Tüm .rib dosyalarını SSR modülü olarak outDir içine yazar. env verilirse
 *  import.meta.env.* sabitlenir (process.env sunucuda çalışma zamanında kalır). */
export async function compileSsrAll(root, outDir, { env = null, taban = '' } = {}) {
  fs.rmSync(outDir, { recursive: true, force: true });
  const define = env ? envTanimlari(env, { prod: true, processEnv: false }) : null;
  const t = String(taban || '').replace(/\/+$/, '');
  for (const rel of ribFiles(root)) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const srcDir = path.dirname(path.join(root, rel));
    const { js } = compile(src, {
      filename: rel,
      generate: 'ssr',
      taban: t,
      resolveImport: (s) => {
        if (s === 'ribbath') return pathToFileURL(path.join(RUNTIME_DIR, 'index.js')).href;
        if (s === 'ribbath/ssr') return pathToFileURL(path.join(RUNTIME_DIR, 'ssr.js')).href;
        if (s === 'ribbath/router') return pathToFileURL(path.join(RUNTIME_DIR, 'ssr-router.js')).href;
        if (s === 'ribbath/mat') return pathToFileURL(path.join(RUNTIME_DIR, 'mat.js')).href;
        if (s.endsWith('.rib')) return s + '.js';
        if (s.startsWith('.')) return pathToFileURL(path.resolve(srcDir, s)).href;
        return s;
      },
    });
    const out = path.join(outDir, rel + '.js');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, await envIleDerle(js, define));
  }
}

const LS = new RegExp("[" + String.fromCharCode(0x2028, 0x2029) + "]", "g");
const BS = String.fromCharCode(92); // ters egik cizgi
const safeJson = (v) => JSON.stringify(v ?? null).replace(/</g, BS + 'u003c').replace(LS, (c) => BS + 'u' + c.charCodeAt(0).toString(16));
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Sayfanın verisini sunucuda yükler (<script context="sunucu"> içindeki yukle()). */
export async function loadPageData(ssrDir, page, ctx) {
  const mod = await import(pathToFileURL(path.join(ssrDir, page.rel + '.js')).href);
  return { mod, veri: typeof mod.yukle === 'function' ? await mod.yukle(ctx) : undefined };
}

/**
 * Bir sayfayı sunucuda HTML'e çevirir.
 * ssrDir null ise yalnızca istemci kabuğu üretilir.
 */
export async function renderDocument({ ssrDir, project, url, istek, pageUrl, dev = false, onError, config = {}, cssHref = null, taban = '' }) {
  const T = String(taban || '').replace(/\/+$/, '');
  const yol = (p) => publicUrl(p, T);
  const rota = stripTaban(url.pathname, T);
  const hit = matchPage(project.pages, rota);
  let body = '', styles = '', title = config.baslik || 'Ribbath', status = hit ? 200 : 404, veri;
  const preload = [`${T}/_rib/index.js`, `${T}/_rib/router.js`, `${T}/_rib/motion.js`, `${T}/_rib/routes.js`];
  if (hit) preload.push(pageUrl(hit.page.rel));
  else if (project.notFound) preload.push(pageUrl(project.notFound));
  if (project.layout) preload.push(pageUrl(project.layout));

  if (ssrDir) {
    try {
      const imp = (rel) => import(pathToFileURL(path.join(ssrDir, rel + '.js')).href);
      const params = hit ? hit.params : {};
      let Page;
      if (hit) {
        const r = await loadPageData(ssrDir, hit.page, { params, url, istek });
        Page = r.mod.default;
        veri = r.veri;
      } else if (project.notFound) Page = (await imp(project.notFound)).default;
      const Layout = project.layout ? (await imp(project.layout)).default : null;
      const css = new Map();
      globalThis.__ribBaslik = null;
      globalThis.__ribKonum = url;
      globalThis.__ribTaban = T || null;
      let html = Page ? Page.render({ params, url, veri }, css) : '404 · Sayfa bulunamadı';
      if (Layout) {
        const inner = html;
        html = Layout.render({ $$slot: () => inner }, css);
      }
      body = html;
      if (globalThis.__ribBaslik) title = globalThis.__ribBaslik;
      styles = [...css].map(([id, c]) => `<style data-rib="${id}">${c}</style>`).join('');
    } catch (e) {
      // SSR başarısız olursa sayfa yine de istemcide çalışır.
      if (onError) onError(e);
      body = '';
      styles = '';
    }
  }

  const dark = !!config.darkrib;
  // kendi barındırılan yazı tipi: gövde ağırlığını önden yükle (düzen kayması olmasın)
  const font = dark && typeof config.darkrib === 'object' && config.darkrib.font?.yol ? config.darkrib.font : null;
  const fontFiles = !font ? [] : font.agirlikAraligi ? [`${font.yol}.woff2`]
    : [400, 600].filter((w) => (font.agirliklar || [400, 500, 600, 700]).includes(w)).map((w) => `${font.yol}-${w}-latin.woff2`);
  const fontPreload = fontFiles.map((file) => `<link rel="preload" href="${escHtml(yol(file))}" as="font" type="font/woff2" crossorigin>`).join('');
  const tabanScript = T ? `<script>globalThis.__ribTaban=${safeJson(T)};</script>` : '';
  const html = `<!doctype html>
<html lang="${escHtml(config.dil || 'tr')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<script type="importmap">{"imports":{"ribbath":"${T}/_rib/index.js","ribbath/router":"${T}/_rib/router.js","ribbath/mat":"${T}/_rib/mat.js"}}</script>
${tabanScript}
<title>${escHtml(title)}</title>
${dark ? '<meta name="color-scheme" content="dark">\n<meta name="theme-color" content="#000000">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">' : ''}
${config.aciklama ? `<meta name="description" content="${escHtml(config.aciklama)}">` : ''}
<link rel="icon" href="${escHtml(yol(config.ikon || 'data:,'))}">
${fontPreload}
${cssHref ? `<link rel="stylesheet" href="${escHtml(cssHref)}">` : ''}
${preload.map((p) => `<link rel="modulepreload" href="${escHtml(p)}">`).join('\n')}
${styles}
</head>
<body>
<div id="app">${body}</div>
${veri !== undefined ? `<script id="__rib_veri" type="application/json">${safeJson({ veri })}</script>` : ''}
<script type="module">import { start } from "${T}/_rib/router.js"; import r from "${T}/_rib/routes.js"; start(r, { dev: ${dev ? 'true' : 'false'}, motion: ${safeJson(config.sayfaAnimasyonu || false)} });</script>
${dev ? `<script>new EventSource("${T}/_rib/olaylar").onmessage = () => location.reload();</script>` : ''}
</body>
</html>`;
  return { html, status, veri };
}

/** /_rib/veri/<yol>.json isteğinden sayfa yolunu çıkarır. */
export function dataPathFrom(pathname) {
  const p = pathname.slice('/_rib/veri'.length).replace(/\.json$/, '');
  return p === '/index' ? '/' : p;
}

// ---------------------------------------------------------------- HTTP yardımcıları

export function makeRequest(req, url) {
  let bodyP;
  const body = () => (bodyP ??= new Promise((res, rej) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks)));
    req.on('error', rej);
  }));
  return {
    method: req.method,
    url,
    headers: req.headers,
    params: {},
    text: async () => (await body()).toString('utf8'),
    json: async () => JSON.parse((await body()).toString('utf8') || 'null'),
  };
}

export function send(req, res, status, body, type, extra = {}) {
  const headers = { 'content-type': type, ...extra };
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const ae = String(req.headers['accept-encoding'] || '');
  if (buf.length > 1024 && /^(text|application\/(json|javascript|xml)|image\/svg)/.test(type)) {
    if (ae.includes('br')) { buf = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }); headers['content-encoding'] = 'br'; }
    else if (ae.includes('gzip')) { buf = zlib.gzipSync(buf); headers['content-encoding'] = 'gzip'; }
    headers.vary = 'accept-encoding';
  }
  headers['content-length'] = buf.length;
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

/** dir içinden güvenli dosya çözümü (dizin dışına çıkmayı engeller). */
export function safeFile(dir, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  const full = path.resolve(dir, '.' + p);
  if (full !== dir && !full.startsWith(dir + path.sep)) return null;
  try { if (fs.statSync(full).isFile()) return full; } catch {}
  return null;
}

export function serveFile(req, res, file, cache = 'no-cache') {
  const st = fs.statSync(file);
  const etag = `"${st.size.toString(36)}-${st.mtimeMs.toString(36)}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); return res.end(); }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  send(req, res, 200, fs.readFileSync(file), type, { etag, 'cache-control': cache });
}

/** api/ klasöründeki rotaları çalıştırır: export function GET(istek) {...} */
export async function handleApi(root, req, res, url, version = '') {
  const apiDir = path.join(root, 'api');
  const rest = url.pathname.slice('/api'.length) || '/';
  const candidates = [rest + '.js', rest.replace(/\/$/, '') + '/index.js'];
  let file = null;
  for (const c of candidates) { file = safeFile(apiDir, c); if (file) break; }
  if (!file) return send(req, res, 404, JSON.stringify({ hata: 'API rotası bulunamadı' }), MIME['.json']);
  const mod = await import(pathToFileURL(file).href + (version ? `?v=${version}` : ''));
  const handler = mod[req.method] || mod.default;
  if (typeof handler !== 'function') return send(req, res, 405, JSON.stringify({ hata: `${req.method} desteklenmiyor` }), MIME['.json']);
  const istek = makeRequest(req, url);
  const out = await handler(istek);
  if (typeof Response !== 'undefined' && out instanceof Response) {
    const headers = Object.fromEntries(out.headers);
    return send(req, res, out.status, Buffer.from(await out.arrayBuffer()), headers['content-type'] || 'application/octet-stream', headers);
  }
  if (typeof out === 'string') return send(req, res, 200, out, MIME['.txt']);
  if (out === undefined) { res.writeHead(204); return res.end(); }
  return send(req, res, 200, JSON.stringify(out), MIME['.json']);
}

export function jsonData(req, res, veri) {
  send(req, res, 200, JSON.stringify({ veri: veri ?? null }), MIME['.json'], { 'cache-control': 'no-store' });
}
