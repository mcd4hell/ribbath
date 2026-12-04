// dist/ statik olarak sunulduğunda temel sayfaların açıldığını doğrular.
//   node test/dist-statik.mjs          (önce: node bin/rib.js derle ornek)
// Hiçbir Node sunucusu/SSR kullanmaz — yalnızca dosya sunar.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'ornek', 'dist');
const PORT_HTTP = 3310;
const PORT_CDP = 9440;
// TABAN=/ribbath ile alt dizin (GitHub Pages) davranışı sınanır.
const TABAN = String(process.env.TABAN || '').replace(/\/+$/, '');
const EDGE = process.env.EDGE_PATH
  || ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('dist yok — önce: node bin/rib.js derle ornek');
  process.exit(1);
}
if (!EDGE) { console.error('Edge/Chrome bulunamadı.'); process.exit(2); }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};

// Sadece dosya sunan statik sunucu (GitHub Pages / Netlify / Vercel static davranışı)
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let rel = decodeURIComponent(url.pathname);
  if (TABAN) {
    if (rel !== TABAN && !rel.startsWith(TABAN + '/')) { res.writeHead(404, { 'content-type': 'text/plain' }).end('404'); return; }
    rel = rel.slice(TABAN.length) || '/';
  }
  let file = path.join(DIST, rel);
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    const alt = path.join(DIST, rel.replace(/\/?$/, '/index.html'));
    if (fs.existsSync(alt)) file = alt;
    else { res.writeHead(404, { 'content-type': 'text/plain' }).end('404'); return; }
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT_HTTP, r));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(process.env.TEMP || '/tmp', 'rib-static-'));
const br = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT_CDP}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });

let targets = null;
for (let i = 0; i < 80; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT_CDP}/json`)).json(); if (targets.find((t) => t.type === 'page')) break; } catch {}
  await sleep(200);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const logs = [];
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') logs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') logs.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result.result.value;
};
await send('Runtime.enable');
await send('Page.enable');

let pass = 0, fail = 0;
const check = (n, c, info) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, info ?? ''); } };
const git = async (p) => { await send('Page.navigate', { url: `http://localhost:${PORT_HTTP}${p}` }); await sleep(1200); };

console.log(`statik dist (dosya sunucusu, SSR yok)${TABAN ? ' · taban ' + TABAN : ''}`);
const gitT = (p) => git(TABAN + p);
await gitT('/');
check('SSR HTML hazır geldi', (await ev(`document.querySelector('h1').textContent`)).includes('A compiled language'));
check('istemci canlandı (router modülü yüklendi)', await ev(`document.querySelectorAll('.ios-tab').length >= 5`));
check('darkrib CSS yüklendi', await ev(`getComputedStyle(document.documentElement).backgroundColor === 'rgb(0, 0, 0)'`));
check('Montserrat taban yolundan yükleniyor', await ev(`
  [...document.fonts].some((font) => font.family === 'Montserrat' && font.status === 'loaded') &&
  performance.getEntriesByType('resource').filter(({ name }) => name.endsWith('.woff2')).map(({ name }) => new URL(name).pathname).join() === '${TABAN}/fonts/montserrat.woff2'
`));
await ev(`document.querySelector('.ios-tab[href="${TABAN}/mat"]').click()`);
await sleep(900);
check('istemci tarafı gezinme → /mat', (await ev(`document.querySelector('h1').textContent`)).includes('Solve equations'));
check('mat sayfası motoru çalıştırıyor', await ev(`document.body.textContent.includes('1.5213797068')`));
check('adres çubuğu tabanlı', (await ev(`location.pathname`)) === `${TABAN}/mat`);
await gitT('/bilesenler');
check('önceden oluşturulmuş /bilesenler', (await ev(`document.querySelector('h1').textContent`)).trim() === 'Components');
check('konsolda hata yok', logs.length === 0, logs.join('\n'));

console.log(`\n${pass} geçti, ${fail} kaldı`);
ws.close();
br.kill();
server.close();
process.exit(fail ? 1 : 0);
