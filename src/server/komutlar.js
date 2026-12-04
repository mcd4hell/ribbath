// CLI komutları: gelistir (dev), derle (build), baslat (start), yeni (proje oluştur)
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import {
  PKG, RUNTIME_DIR, MIME, posix, ribFiles, jsFiles, scanPages, routesModule, compileClient, compileSsrAll,
  renderDocument, loadPageData, matchPage, dataPathFrom, send, safeFile, serveFile, handleApi, jsonData,
  loadConfig, darkribCss, hasBareImport, esbuildIstemci, loadEnv, envTanimlari, envIleDerle, stripTaban,
} from './proje.js';

const RUNTIME_FILES = new Set(['index.js', 'router.js', 'motion.js', 'mat.js', 'dev-overlay.js']);

async function minifyJs(code) {
  try {
    const { transform } = await import('esbuild');
    return (await transform(code, { minify: true, format: 'esm', target: 'es2022', legalComments: 'none' })).code;
  } catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND') return code; // esbuild yoksa küçültmeden devam
    throw e;
  }
}

const renk = (k, s) => (process.stdout.isTTY ? `\x1b[${k}m${s}\x1b[0m` : s);
const log = (...a) => console.log(renk(35, '[rib]'), ...a);
const hataLog = (e) => console.error(renk(31, '[rib] ' + (e && e.message ? e.message : e)) + (e && e.stack && !String(e.name).includes('RibHatasi') ? '\n' + e.stack.split('\n').slice(1, 4).join('\n') : ''));

/** URL tabanını normalleştirir: "ribbath/" -> "/ribbath", "/" -> "". */
const tabanNorm = (t) => {
  t = String(t || '').trim().replace(/\/+$/, '');
  if (!t || t === '/') return '';
  return t.startsWith('/') ? t : '/' + t;
};

function listen(server, port) {
  return new Promise((resolve) => {
    server.once('error', (e) => {
      if (e.code === 'EADDRINUSE') { log(`${port} portu dolu, ${port + 1} deneniyor...`); resolve(listen(server, port + 1)); }
      else throw e;
    });
    server.listen(port, () => resolve(port));
  });
}

// ================================================================ gelistir

export async function gelistir(root, port = 3000, opts = {}) {
  root = path.resolve(root);
  const ssrBase = path.join(root, '.rib', 'ssr');
  let version = 0;
  let ssrDir = null;
  let ssrError = null;
  let project = scanPages(root);
  let config = await loadConfig(root);
  let taban = tabanNorm(opts.taban ?? process.env.RIB_TABAN ?? config.taban);
  let env = loadEnv(root, 'development');
  let cssCache = null;
  const clientCache = new Map();
  const envCache = new Map();
  const clients = new Set();
  const cssHref = () => (config.darkrib ? `${taban}/_rib/darkrib.css` : null);

  async function ensureSsr() {
    if (ssrDir) return;
    version++;
    const dir = path.join(ssrBase, 'v' + version);
    try { await compileSsrAll(root, dir, { env, taban }); ssrDir = dir; ssrError = null; } catch (e) { ssrError = e; }
    // eski sürümleri temizle
    if (fs.existsSync(ssrBase)) for (const d of fs.readdirSync(ssrBase)) if (d !== 'v' + version) fs.rmSync(path.join(ssrBase, d), { recursive: true, force: true });
  }

  let timer = null;
  fs.watch(root, { recursive: true }, (_ev, file) => {
    if (!file) return;
    const f = posix(file);
    if (/^(\.rib|dist|node_modules|\.git)(\/|$)/.test(f)) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      clientCache.clear();
      envCache.clear();
      ssrDir = null;
      cssCache = null;
      project = scanPages(root);
      if (/rib\.config/.test(f)) { config = await loadConfig(root); taban = tabanNorm(opts.taban ?? process.env.RIB_TABAN ?? config.taban); }
      if (/(^|\/)\.env/.test(f)) env = loadEnv(root, 'development');
      log(renk(2, `değişti: ${f}`));
      for (const c of clients) c.write('data: yenile\n\n');
    }, 40);
  });

  const pageUrl = (rel) => taban + '/' + rel;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ham = url.pathname;
    const p = stripTaban(ham, taban);
    if (p !== ham) url.pathname = p;
    const t0 = performance.now();
    try {
      if (p === '/_rib/olaylar') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        res.write(': bağlandı\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (p.startsWith('/_rib/') && RUNTIME_FILES.has(p.slice(6))) return serveFile(req, res, path.join(RUNTIME_DIR, p.slice(6)));
      if (p === '/_rib/routes.js') return send(req, res, 200, routesModule(project, pageUrl), MIME['.js'], { 'cache-control': 'no-cache' });
      if (p === '/_rib/darkrib.css') {
        cssCache ??= await darkribCss(root, config, { taban });
        return send(req, res, 200, cssCache, MIME['.css'], { 'cache-control': 'no-cache' });
      }
      if (p.startsWith('/_rib/veri/')) {
        const hit = matchPage(project.pages, dataPathFrom(p));
        if (!hit) return send(req, res, 404, '{"veri":null}', MIME['.json']);
        await ensureSsr();
        if (ssrError) throw ssrError;
        const r = await loadPageData(ssrDir, hit.page, { params: hit.params, url: new URL(dataPathFrom(p) + url.search, url), istek: req });
        return jsonData(req, res, r.veri);
      }
      if (p.startsWith('/api/') || p === '/api') return await handleApi(root, req, res, url, String(version) + Date.now());

      // genel/ klasöründeki statik dosyalar kökten sunulur
      const pub = safeFile(path.join(root, 'genel'), p);
      if (pub) return serveFile(req, res, pub);

      // .rib -> derlenmiş JS (istek anında, önbellekli)
      if (p.endsWith('.rib')) {
        const file = safeFile(root, p);
        if (!file || /(^|\/)(api|node_modules|dist|\.rib)\//.test(posix(path.relative(root, file)))) return send(req, res, 404, 'bulunamadı', MIME['.txt']);
        const rel = posix(path.relative(root, file));
        let js = clientCache.get(rel);
        if (!js) {
          let compiled = '';
          try { compiled = compileClient(root, rel, { taban }); } catch (e) {
            hataLog(e);
            compiled = `throw new Error(${JSON.stringify(e.message)});`;
          }
          // Bare import (npm paketi) varsa esbuild ile paketle → derlenmiş modül bağımsız olur.
          const define = envTanimlari(env);
          js = hasBareImport(compiled)
            ? await esbuildIstemci(compiled, path.dirname(path.join(root, rel)), define)
            : await envIleDerle(compiled, define);
          clientCache.set(rel, js);
        }
        return send(req, res, 200, js, MIME['.js'], { 'cache-control': 'no-cache' });
      }
      // Projedeki düz JS/CSS modülleri (api/ hariç)
      if (/\.(m?js|css)$/.test(p)) {
        const file = safeFile(root, p);
        if (file && !/^(api|node_modules|dist|\.rib)\//.test(posix(path.relative(root, file)))) {
          if (/\.m?js$/.test(p)) {
            const src = fs.readFileSync(file, 'utf8');
            // npm paketi import eden modül → esbuild ile paketle (tarayıcı bare import çözemez)
            if (hasBareImport(src)) {
              let out = envCache.get(file + '\0bundle');
              if (!out) { out = await esbuildIstemci(src, path.dirname(file), envTanimlari(env)); envCache.set(file + '\0bundle', out); }
              return send(req, res, 200, out, MIME['.js'], { 'cache-control': 'no-cache' });
            }
            // import.meta.env / process.env kullanıyorsa değerleri sabitle
            if (/(import\.meta\.env|process\.env)/.test(src)) {
              let out = envCache.get(file);
              if (!out) { out = await envIleDerle(src, envTanimlari(env)); envCache.set(file, out); }
              return send(req, res, 200, out, MIME['.js'], { 'cache-control': 'no-cache' });
            }
          }
          return serveFile(req, res, file);
        }
        return send(req, res, 404, 'bulunamadı', MIME['.txt']);
      }
      if (path.extname(p)) return send(req, res, 404, 'bulunamadı', MIME['.txt']);

      // Sayfa: sunucuda render et
      await ensureSsr();
      if (ssrError) hataLog(ssrError);
      const { html, status } = await renderDocument({
        ssrDir: ssrError ? null : ssrDir, project, url, istek: req, pageUrl, dev: true, config, cssHref: cssHref(), taban,
        onError: (e) => { log(renk(33, 'SSR hatası, sayfa yalnızca istemcide oluşturulacak:')); hataLog(e); },
      });
      send(req, res, status, html, MIME['.html'], { 'cache-control': 'no-cache' });
      log(`${renk(32, status)} ${p} ${renk(2, (performance.now() - t0).toFixed(1) + 'ms')}`);
    } catch (e) {
      hataLog(e);
      if (!res.headersSent) send(req, res, 500, `Sunucu hatası: ${e.message}`, MIME['.txt']);
    }
  });

  const actual = await listen(server, port);
  log(`geliştirme sunucusu hazır → ${renk(36, `http://localhost:${actual}`)}`);
  log(renk(2, `${project.pages.length} sayfa: ${project.pages.map((x) => x.route).join(', ')}`));
  return server;
}

// ================================================================ derle

export async function derle(root, opts = {}) {
  root = path.resolve(root);
  const t0 = performance.now();
  const dist = path.join(root, 'dist');
  fs.rmSync(dist, { recursive: true, force: true });
  const app = path.join(dist, '_rib', 'app');
  fs.mkdirSync(app, { recursive: true });

  // 1) statik dosyalar
  const pub = path.join(root, 'genel');
  if (fs.existsSync(pub)) fs.cpSync(pub, dist, { recursive: true });

  const config = await loadConfig(root);
  const env = loadEnv(root, 'production');
  const define = envTanimlari(env, { prod: true });
  const taban = tabanNorm(opts.taban ?? process.env.RIB_TABAN ?? config.taban);
  if (taban) log(`URL tabanı: ${renk(36, taban)}`);

  // 2) istemci modülleri (npm paketi varsa önce paketlenir, sonra esbuild ile küçültülür)
  let count = 0, hamBoyut = 0, kucukBoyut = 0;
  const queue = [];
  const modules = new Map();
  /** Bare import varsa esbuild ile tek dosyaya paketle (minify öncesi — minify edilmiş
   *  kodu tekrar ayrıştırmak kapsam yeniden adlandırmasında çakışabiliyor). */
  const paketle = async (js, kaynakDizin, etiket) => {
    if (!hasBareImport(js)) return js;
    log(`npm paket paketlendi: ${etiket}`);
    return await esbuildIstemci(js, kaynakDizin, define);
  };
  for (const rel of ribFiles(root)) {
    const js = await paketle(
      await envIleDerle(compileClient(root, rel, { build: true, taban }), define),
      path.dirname(path.join(root, rel)),
      rel,
    );
    modules.set(path.join(app, rel + '.js'), js);
    queue.push([rel, js]);
    count++;
  }
  // Yalnızca istemci kodunun gerçekten import ettiği düz JS dosyalarını kopyala
  // (sunucu bloklarında kullanılan modüller tarayıcıya gitmez).
  const copied = new Set();
  const projectJs = new Set(jsFiles(root));
  while (queue.length) {
    const [rel, code] = queue.pop();
    for (const m of code.matchAll(/(?:import|export)\s*(?:[^'"]*?from\s*)?["'](\.{1,2}\/[^"']+)["']|import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) {
      const spec = m[1] || m[2];
      if (spec.endsWith('.rib.js')) continue;
      const dep = posix(path.normalize(path.join(path.dirname(rel), spec)));
      if (copied.has(dep) || !projectJs.has(dep)) continue;
      copied.add(dep);
      const src = fs.readFileSync(path.join(root, dep), 'utf8');
      const js = await paketle(await envIleDerle(src, define), path.dirname(path.join(root, dep)), dep);
      modules.set(path.join(app, dep), js);
      queue.push([dep, js]);
    }
  }

  for (const file of RUNTIME_FILES) {
    modules.set(path.join(dist, '_rib', file), fs.readFileSync(path.join(RUNTIME_DIR, file), 'utf8'));
  }
  const entries = [...modules];
  // esbuild bağımsız modülleri paralel küçültür. Büyük projelerde iş sayısı sınırlı kalır.
  for (let i = 0; i < entries.length; i += 16) {
    const batch = entries.slice(i, i + 16);
    const output = await Promise.all(batch.map(([, js]) => minifyJs(js)));
    for (const [j, [out, js]] of batch.entries()) {
      hamBoyut += Buffer.byteLength(js);
      kucukBoyut += Buffer.byteLength(output[j]);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, output[j]);
    }
  }
  const project = scanPages(root);
  const pageUrl = (rel) => taban + '/_rib/app/' + rel + '.js';
  fs.writeFileSync(path.join(dist, '_rib', 'routes.js'), await minifyJs(routesModule(project, pageUrl)));

  // darkrib CSS (içerik özetli ad: sonsuza kadar önbelleklenebilir)
  let cssHref = null, cssBoyut = 0;
  if (config.darkrib) {
    const css = await darkribCss(root, config, { minify: true, taban });
    const h = crypto.createHash('sha1').update(css).digest('hex').slice(0, 8);
    const cssYol = `/_rib/darkrib.${h}.css`;
    cssHref = taban + cssYol;
    fs.writeFileSync(path.join(dist, cssYol), css);
    cssBoyut = zlib.gzipSync(css).length;
  }

  // 3) sunucu (SSR) modülleri — dist/ dışında tutulur, statik hostinge asla gitmez
  const serverOut = path.join(root, '.rib', 'sunucu');
  const ssrDir = path.join(serverOut, 'moduller');
  await compileSsrAll(root, ssrDir, { env, taban });
  fs.writeFileSync(path.join(serverOut, 'proje.json'), JSON.stringify({ ...project, cssHref, taban }, null, 1));

  // 4) statik rotaları önceden HTML'e çevir
  const written = [];
  for (const pg of project.pages.filter((x) => !x.dynamic)) {
    const url = new URL(pg.route, 'http://localhost');
    const { html, veri } = await renderDocument({ ssrDir, project, url, pageUrl, onError: hataLog, config, cssHref, taban });
    const file = path.join(dist, pg.route === '/' ? 'index.html' : pg.route.slice(1) + '/index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
    if (pg.sunucu) {
      const df = path.join(dist, '_rib', 'veri', (pg.route === '/' ? 'index' : pg.route.slice(1)) + '.json');
      fs.mkdirSync(path.dirname(df), { recursive: true });
      fs.writeFileSync(df, JSON.stringify({ veri: veri ?? null }));
    }
    written.push(pg.route);
  }
  // dinamik rotalar ve 404 için kabuk
  const nf = await renderDocument({ ssrDir, project, url: new URL('/__404__', 'http://localhost'), pageUrl, onError: hataLog, config, cssHref, taban });
  fs.writeFileSync(path.join(dist, '404.html'), nf.html);

  const gz = (f) => zlib.gzipSync(fs.readFileSync(f)).length;
  const rt = ['index.js', 'router.js', 'motion.js'].reduce((size, file) => size + gz(path.join(dist, '_rib', file)), 0);
  const kb = (n) => (n / 1024).toFixed(1) + ' KB';
  log(`${count} bileşen derlendi, ${written.length} sayfa önceden oluşturuldu: ${written.join(', ')}`);
  log(`JS küçültüldü: ${kb(hamBoyut)} → ${renk(36, kb(kucukBoyut))}`);
  log(`çalışma zamanı + yönlendirici: ${renk(36, kb(rt))} (gzip)`);
  if (cssHref) log(`darkrib CSS: ${renk(36, kb(cssBoyut))} (gzip) → ${cssHref}`);
  log(`bitti → ${posix(path.relative(process.cwd(), dist)) || 'dist'} ${renk(2, (performance.now() - t0).toFixed(0) + 'ms')}`);
}

// ================================================================ baslat

export async function baslat(root, port = 3000, opts = {}) {
  root = path.resolve(root);
  const dist = path.join(root, 'dist');
  const serverOut = path.join(root, '.rib', 'sunucu');
  if (!fs.existsSync(path.join(serverOut, 'proje.json')) || !fs.existsSync(dist)) {
    console.error('Önce derleyin: rib derle');
    process.exit(1);
  }
  const project = JSON.parse(fs.readFileSync(path.join(serverOut, 'proje.json'), 'utf8'));
  const ssrDir = path.join(serverOut, 'moduller');
  const config = await loadConfig(root);
  const taban = tabanNorm(opts.taban ?? process.env.RIB_TABAN ?? project.taban ?? config.taban);
  const pageUrl = (rel) => taban + '/_rib/app/' + rel + '.js';
  loadEnv(root, 'production');
  const cssHref = project.cssHref;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ham = url.pathname;
    const p = stripTaban(ham, taban);
    if (p !== ham) url.pathname = p;
    try {
      if (p.startsWith('/api/') || p === '/api') return await handleApi(root, req, res, url);
      if (p.startsWith('/_rib/veri/')) {
        const hit = matchPage(project.pages, dataPathFrom(p));
        if (!hit) return send(req, res, 404, '{"veri":null}', MIME['.json']);
        const r = await loadPageData(ssrDir, hit.page, { params: hit.params, url: new URL(dataPathFrom(p) + url.search, url), istek: req });
        return jsonData(req, res, r.veri);
      }
      const hit = matchPage(project.pages, p);
      // Verisi olmayan statik sayfalar: önceden üretilmiş HTML
      if (!(hit && hit.page.sunucu)) {
        const file = safeFile(dist, p) || safeFile(dist, p.replace(/\/?$/, '/index.html'));
        if (file) return serveFile(req, res, file, p.startsWith('/_rib/darkrib.') && p.endsWith('.css') ?'public, max-age=31536000, immutable' : p.startsWith('/_rib/') || file.endsWith('.html') ? 'no-cache' : 'public, max-age=3600');
        if (path.extname(p)) return send(req, res, 404, 'bulunamadı', MIME['.txt']);
      }
      const { html, status } = await renderDocument({ ssrDir, project, url, istek: req, pageUrl, onError: hataLog, config, cssHref, taban });
      send(req, res, status, html, MIME['.html'], { 'cache-control': 'no-cache' });
    } catch (e) {
      hataLog(e);
      if (!res.headersSent) send(req, res, 500, 'Sunucu hatası', MIME['.txt']);
    }
  });
  const actual = await listen(server, Number(process.env.PORT) || port);
  log(`üretim sunucusu → ${renk(36, `http://localhost:${actual}${taban || '/'}`)}`);
  return server;
}

// ================================================================ yeni

export function yeni(hedef) {
  const dest = path.resolve(hedef);
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) { console.error(`"${hedef}" boş değil.`); process.exit(1); }
  fs.cpSync(path.join(PKG, 'ornek'), dest, { recursive: true, filter: (s) => !/[\\/](dist|\.rib)([\\/]|$)/.test(s) });
  log(`proje oluşturuldu: ${hedef}`);
  log(`başlatmak için: rib gelistir ${hedef}`);
}
