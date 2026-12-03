// Ekran görüntüsü aracı: örnek projeyi derler, sunucuyu başlatır ve
// docs/screens/*.png üretir. Gereksinim: Edge/Chrome (headless).
//
//   node test/screenshots.mjs            # ornek/dist hazır olmalı (rib derle ornek)
//
// Görseller README'de kullanılır; yeniden üretmek için bu betiği çalıştır.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screens');
const PORT_HTTP = 3230;
const PORT_CDP = 9411;
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const SHOTS = [
  { file: 'home-desktop.png', url: '/', w: 1280, h: 900 },
  { file: 'home-mobile.png', url: '/', w: 390, h: 844 },
  { file: 'board-desktop.png', url: '/pano', w: 1280, h: 900 },
  { file: 'ui-desktop.png', url: '/ui', w: 1280, h: 900 },
  { file: 'ui-mobile.png', url: '/ui', w: 390, h: 844 },
  { file: 'components-desktop.png', url: '/bilesenler', w: 1280, h: 900 },
  { file: 'mat-desktop.png', url: '/mat', w: 1280, h: 1900 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, [path.join(ROOT, 'bin', 'rib.js'), 'baslat', path.join(ROOT, 'ornek'), `--port=${PORT_HTTP}`], { stdio: 'ignore' });
const profile = fs.mkdtempSync(path.join(process.env.TEMP || '/tmp', 'rib-shots-'));
const browser = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT_CDP}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });

let targets = null;
for (let i = 0; i < 80; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT_CDP}/json`)).json();
    if (targets.find((t) => t.type === 'page')) break;
  } catch {}
  await sleep(200);
}
if (!targets) {
  console.error('Tarayıcı açılamadı. EDGE_PATH ortam değişkenini kontrol et.');
  process.exit(1);
}

const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });

for (const s of SHOTS) {
  await send('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: 2, mobile: s.w < 600 });
  await send('Page.navigate', { url: `http://localhost:${PORT_HTTP}${s.url}` });
  await sleep(1400);
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const file = path.join(OUT, s.file);
  fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
  const kb = Math.round(fs.statSync(file).size / 1024);
  console.log(`${s.file.padEnd(26)} ${s.w}x${s.h}  ${kb} KB`);
}

ws.close();
browser.kill();
server.kill();
console.log(`\n${SHOTS.length} görsel → docs/screens/`);
