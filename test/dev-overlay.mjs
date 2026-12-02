// Geliştirme hata katmanı testi: node test/dev-overlay.mjs
// Dev sunucusunu başlatır, bilerek hata fırlatan bir sayfa açar ve katmanı doğrular.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const ORNEK = path.join(ROOT, 'ornek');
const SAYFA = path.join(ORNEK, 'sayfalar', 'hata-katmani.rib');
const PORT = 3400 + Math.floor(Math.random() * 400);
const CDP = PORT + 500;

const ADAYLAR = [
  process.env.CHROME_YOLU,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);
const TARAYICI = ADAYLAR.find((p) => fs.existsSync(p));
if (!TARAYICI) { console.error('Chrome/Edge bulunamadı (CHROME_YOLU ayarlayın).'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (ad, kosul, bilgi) => {
  if (kosul) { pass++; console.log('  ✓', ad); }
  else { fail++; console.log('  ✗', ad, bilgi ?? ''); }
};

fs.writeFileSync(SAYFA, `<script>
  throw new Error('Katman testi: bilerek atıldı');
</script>
<p>bu görünmemeli</p>
`);

const sunucu = spawn(process.execPath, ['bin/rib.js', 'gelistir', 'ornek', `--port=${PORT}`], { cwd: ROOT, stdio: 'ignore' });
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'rib-ov-'));
const br = spawn(TARAYICI, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${prof}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });

let ws, sunucuKapat = () => {}, brKapat = () => {};
const temizle = () => {
  try { ws?.close(); } catch {}
  try { brKapat(); } catch {}
  try { sunucuKapat(); } catch {}
  try { fs.rmSync(SAYFA, { force: true }); } catch {}
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
};
process.on('exit', temizle);
process.on('SIGINT', () => { temizle(); process.exit(130); });

try {
  // sunucunun ayağa kalkmasını bekle
  let hazir = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) { hazir = true; break; } } catch {}
    await sleep(200);
  }
  if (!hazir) throw new Error('dev sunucusu açılmadı');

  let targets;
  for (let i = 0; i < 80; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); if (targets.find((t) => t.type === 'page')) break; } catch {}
    await sleep(200);
  }
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');

  console.log('dev hata katmanı');
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/hata-katmani` });
  await sleep(2500);

  check('katman DOM\'a eklendi', await ev(`!!document.getElementById('__rib_hata')`));
  check('Shadow DOM kullanılıyor (CSS sızmaz)', await ev(`!!document.getElementById('__rib_hata')?.shadowRoot`));
  const mesaj = await ev(`document.getElementById('__rib_hata')?.shadowRoot?.querySelector('.mesaj')?.textContent`);
  check('hata mesajı göründü', /Katman testi/.test(mesaj || ''), `gelen: ${mesaj}`);
  check('yığın izi var', !!(await ev(`document.getElementById('__rib_hata')?.shadowRoot?.querySelector('pre')?.textContent`)));
  check('sayfa içeriği bastırıldı (katman üstte)', await ev(`getComputedStyle(document.getElementById('__rib_hata')).zIndex === '2147483647'`));

  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await sleep(120);
  check('Escape ile kapanıyor', !(await ev(`!!document.getElementById('__rib_hata')`)));

  // sağlıklı bir rotaya geçiş: katman geri gelmemeli
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/hakkinda` });
  await sleep(1800);
  check('normal sayfada katman yok', !(await ev(`!!document.getElementById('__rib_hata')`)));
  check('normal sayfa render oldu', ((await ev(`document.querySelector('h1')?.textContent`)) || '').includes('Hakkında'));
} catch (e) {
  fail++;
  console.log('  ✗ beklenmeyen hata:', e.message);
} finally {
  temizle();
}

console.log(`\n${pass} geçti, ${fail} kaldı`);
process.exit(fail ? 1 : 0);
