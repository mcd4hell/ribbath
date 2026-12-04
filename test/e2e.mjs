// Uçtan uca tarayıcı testi (Chrome / Edge, DevTools protokolü).
//   node test/e2e.mjs http://localhost:3000
// Tarayıcı yolu: CHROME_YOLU ortam değişkeni ya da bilinen kurulum yerleri.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://localhost:3000';
const ADAYLAR = [
  process.env.CHROME_YOLU,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);
const TARAYICI = ADAYLAR.find((p) => fs.existsSync(p));
if (!TARAYICI) { console.error('Chrome/Edge bulunamadı (CHROME_YOLU ayarlayın).'); process.exit(2); }

const PORT = 9300 + Math.floor(Math.random() * 500);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'rib-e2e-'));
// CHROME_FLAGS: CI runnerlarında sandbox çekirdek kısıtları Chrome'u başlatmadan öldürebilir
// (GitHub Actions: --no-sandbox --disable-dev-shm-usage).
const ekBayraklar = (process.env.CHROME_FLAGS ?? '').split(/\s+/).filter(Boolean);
const br = spawn(TARAYICI, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--no-first-run', ...ekBayraklar, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let targets;
for (let i = 0; i < 100; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.find((t) => t.type === 'page')) break; } catch {}
  await sleep(200);
}
const sayfa = targets?.find((t) => t.type === 'page');
if (!sayfa) {
  br.kill();
  throw new Error(`Chrome DevTools portu açılmadı (port ${PORT}) — tarayıcı başlamamış olabilir. CI'da CHROME_FLAGS="--no-sandbox --disable-dev-shm-usage" deneyin.`);
}
const ws = new WebSocket(sayfa.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const logs = [];
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') logs.push('error: ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
  if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result.result.value;
};
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.motionCalls = [];
  const nativeAnimate = Element.prototype.animate;
  Element.prototype.animate = function (frames, timing) {
    const animation = nativeAnimate.call(this, frames, timing);
    motionCalls.push({ node: this, frames, timing, animation });
    return animation;
  };
` });

let pass = 0, fail = 0;
const check = (name, cond, info) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, info ?? ''); } };
const git = async (p) => { await send('Page.navigate', { url: BASE + p }); await sleep(1400); };
const txt = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent?.trim()`);
const all = (sel) => ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent.trim())`);
const tik = async (sel, i = 0) => { await ev(`document.querySelectorAll(${JSON.stringify(sel)})[${i}].click()`); await sleep(60); };

console.log('ana sayfa');
await git('/');
check('SSR + canlanma', (await txt('h1')).includes('A compiled language'));
check('ilk açılışta sayfa animasyonu yok', await ev(`!motionCalls.some((m) => m.node.matches('main'))`));
check('darkrib CSS yüklendi (OLED siyah)', await ev(`getComputedStyle(document.documentElement).backgroundColor === 'rgb(0, 0, 0)'`));
check('ana sayfa başka rotaları ve sunucu saatini kendiliğinden yüklemiyor', await ev(`!performance.getEntriesByType('resource').some(({ name }) => /\\/(api\\/saat|sayfalar\\/(pano|ui|mat|giris)\\.rib)/.test(name))`));
await tik('[aria-label="Increase"]');
check('sayaç: 3 → 4, square 16', (await ev(`document.querySelector('.ios-list strong').textContent`)) === '4' && (await all('.ios-list span')).some((s) => s === 'square 16'));
check('bileşen olayı üst bileşene ulaştı', (await all('.ios-list-footer'))[0].includes('Last value: 4'));
check('store: başlık ve sekme rozeti 1', (await all('.ios-list-header'))[1].includes('1 left') && (await txt('.ios-badge')) === '1');
await ev(`window.__satir = [...document.querySelectorAll('.ios-cell-title')].find((e) => e.textContent.includes('darkrib')).closest('.ios-cell')`);
await ev(`(() => { const i = document.querySelector('.ios-input'); i.value = 'Test işi'; i.dispatchEvent(new Event('input')); })()`);
await sleep(40);
await ev(`document.querySelector('form.ios-cell button').click()`);
await sleep(80);
check('iş eklendi, rozet 2', (await txt('.ios-badge')) === '2' && (await all('.ios-cell-title')).includes('Test işi'));
await tik('[aria-label="Delete: Learn Ribbath"]');
check('anahtarlı liste: silinen öğe gitti, diğer satırın DOM düğümü aynı kaldı', !(await all('.ios-cell-title')).includes('Learn Ribbath') && (await ev(`document.contains(window.__satir) && window.__satir.textContent.includes('darkrib')`)));
await tik('[aria-label^="Complete: Design the first screen"]');
check('tamamla → rozet 1, üstü çizili', (await txt('.ios-badge')) === '1' && (await ev(`window.__satir.querySelector('.ios-cell-title').classList.contains('line-through')`)));
await ev(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Fetch server time')).click()`);
await sleep(500);
check('{#await}: sunucu saati geldi', /\d\d:\d\d/.test((await ev(`[...document.querySelectorAll('.ios-cell-detail')].map(e=>e.textContent).join(' ')`)) || ''));

console.log('gezinme');
await ev(`window.__isaret = 1`);
await ev(`document.querySelector('.ios-tab[href="/blog"]').focus()`);
await sleep(250);
check('klavye odağı rotayı önceden yükler', await ev(`performance.getEntriesByType('resource').some(({ name }) => name.includes('/_rib/veri/blog.json'))`));
await tik('.ios-tab[href="/blog"]');
await sleep(500);
check('blog: sayfa yenilenmeden', (await ev('window.__isaret')) === 1 && (await txt('h1')) === 'Blog');
check('rota geçişi yalnızca içerik alanına uygulanıyor', await ev(`motionCalls.some((m) => m.node.matches('main') && m.timing.duration === 165) && !motionCalls.some((m) => m.node.closest('header'))`));
check('sekme aria-current güncellendi', (await ev(`document.querySelector('.ios-tab[aria-current]').getAttribute('href')`)) === '/blog');
check('sunucu verisi: 3 yazı', (await ev(`document.querySelectorAll('a.ios-cell').length`)) === 3);
await tik('a.ios-cell');
await sleep(500);
check('dinamik rota', (await txt('h1')) === 'Merhaba Ribbath' && (await ev('location.pathname')) === '/blog/merhaba');
check('store gezinmede korunur (rozet 1)', (await txt('.ios-badge')) === '1');
await ev('history.back()');
await sleep(500);
check('geri tuşu', (await txt('h1')) === 'Blog');

console.log('bileşenler');
await git('/bilesenler');
await tik('.ios-segment', 1);
await sleep(350);
check('tint: segment seçimi sınıfı değiştirdi', (await ev(`!!document.querySelector('main .tint-orange')`)) && (await ev(`document.querySelectorAll('.ios-segment')[1].getAttribute('aria-pressed')`)) === 'true');
check('tint rengi uygulandı (turuncu)', (await ev(`getComputedStyle(document.querySelector('.ios-btn')).backgroundColor`)) === 'rgb(255, 159, 10)');
await tik('.ios-switch', 3);
check('anahtar bind:checked', await ev(`document.querySelectorAll('.ios-switch')[3].checked`));
await ev(`(() => { const s = document.querySelector('.ios-search'); s.value = 'sheet'; s.dispatchEvent(new Event('input')); })()`);
await sleep(60);
check('arama filtresi', JSON.stringify(await all('code.ios-cell-title')) === '["ios-sheet"]');
await ev(`[...document.querySelectorAll('button.ios-cell')].find((b) => b.textContent.includes('Open sheet')).click()`);
await sleep(100);
check('sheet açıldı', await ev(`!!document.querySelector('.ios-sheet')`));
await ev(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
await sleep(250);
check('Escape ile kapandı', await ev(`!document.querySelector('.ios-sheet')`));
await ev(`[...document.querySelectorAll('button.ios-cell')].find((b) => b.textContent.includes('Clear cache')).click()`);
await sleep(80);
await ev(`[...document.querySelectorAll('.ios-alert-actions button')].find((b) => b.textContent === 'Delete').click()`);
await sleep(200);
check('uyarı → Delete', (await ev(`!document.querySelector('.ios-alert')`)) && (await all('.ios-cell-title')).includes('Cache cleared.'));
await ev(`[...document.querySelectorAll('input[type=radio]')].find((r) => r.value === 'large').click()`);
await sleep(150);
check('bind:group (radio) tek değeri güncelledi', (await ev(`[...document.querySelectorAll('input[type=radio]')].map((r) => r.checked).join()`)) === 'false,false,true');
await ev(`[...document.querySelectorAll('input[type=checkbox]')].find((r) => r.value === 'lightweight').click()`);
await sleep(150);
check('bind:group (checkbox) diziye ekledi', await ev(`[...document.querySelectorAll('.ios-list-footer')].some((p) => p.textContent.includes('lightweight'))`));

console.log('pano');
await git('/pano');
check('pano: SSR başlık + ilerleme çubuğu', (await txt('h1')) === 'Pano' && (await ev(`!!document.querySelector('progress.ios-progress')`)));
await ev(`(() => { const i = document.querySelector('input[type=text]'); i.value = 'E2E görevi'; i.dispatchEvent(new Event('input')); document.querySelector('form button[type=submit]').click(); })()`);
await sleep(250);
check('pano: görev eklendi', (await all('.ios-cell-title')).some((t) => t.includes('E2E görevi')));
const onceSatirlar = (await all('.ios-cell-title')).slice().sort();
await ev(`window.boardRows = [...document.querySelectorAll('.ios-cell [aria-label^="Sil:"]')].map((button) => button.closest('.ios-cell'))`);
await ev(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Açıklar üstte')).click()`);
await sleep(350);
check('pano: animate:flip sıralaması satırları koruyor', JSON.stringify((await all('.ios-cell-title')).slice().sort()) === JSON.stringify(onceSatirlar));
check('pano: FLIP aynı DOM düğümlerine ayarlanabilir süre uygular', await ev(`boardRows.length > 1 && boardRows.every((row) => row.isConnected) && motionCalls.some((m) => boardRows.includes(m.node) && m.timing.duration === 205 && m.timing.composite === 'add')`));
await ev(`[...document.querySelectorAll('.ios-segmented .ios-segment')].find((b) => b.textContent.trim().startsWith('Açık')).click()`);
await sleep(200);
check('pano: süzgeç (açık) listeyi daralttı', await ev(`document.body.textContent.includes('E2E görevi')`));
await ev(`(() => { const i = document.querySelector('input[type=search]'); i.value = 'zzzz'; i.dispatchEvent(new Event('input')); })()`);
await sleep(200);
check('pano: arama boş durumu', await ev(`document.body.textContent.includes('için sonuç yok')`));
await ev(`localStorage.removeItem('ribbath-pano')`);

console.log('ui kit');
await git('/ui');
check('ui: başlık + 3 sekme', (await txt('h1')) === 'UI kit' && (await ev(`document.querySelectorAll('[role=tab]').length`)) === 3);
await ev(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'States').click()`);
await sleep(300);
check('ui: skeleton görünüyor', (await ev(`document.querySelectorAll('.animate-pulse').length`)) === 3);
await ev(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Show content')).click()`);
await sleep(300);
check('ui: skeleton içerikle değişti', (await ev(`document.querySelectorAll('.animate-pulse').length`)) === 0);
await ev(`[...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'Overview').click()`);
await sleep(250);
await ev(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Open sheet')).click()`);
await sleep(350);
check('ui: sheet açıldı', await ev(`!!document.querySelector('.ios-sheet')`));
check('sheet çıkarken slot içeriğini korur ve etkileşimi durdurur', await ev(`(async () => {
  const panel = document.querySelector('.ios-sheet');
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await Promise.resolve();
  return panel.isConnected && panel.inert && [...panel.querySelectorAll('button')].some((b) => b.textContent === 'Close');
})()`));
check('sheet hızla tekrar açılınca eski panel temizlenir', await ev(`(async () => {
  const old = document.querySelector('.ios-sheet');
  [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Open sheet')).click();
  await Promise.resolve();
  return !old?.isConnected && document.querySelectorAll('.ios-sheet').length === 1;
})()`));
await ev(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
await sleep(400);
check('ui: Escape ile kapandı', await ev(`!document.querySelector('.ios-sheet')`));
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
check('az hareket: sheet yalnızca opaklıkla geri bildirim verir', await ev(`(async () => {
  const start = motionCalls.length;
  [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Open sheet')).click();
  await Promise.resolve(); await Promise.resolve();
  const panel = motionCalls.slice(start).find((m) => m.node.matches('.ios-sheet'));
  return !!panel && panel.timing.duration <= 100 && panel.frames.every((frame) => !('translate' in frame));
})()`));
await ev(`document.querySelector('.ios-tab[href="/mat"]').click()`);
await sleep(300);
check('az hareket: rota geçişi atlanır ve açık panel temizlenir', (await txt('h1')) === 'Solve equations.' && await ev(`!document.querySelector('.ios-sheet') && !motionCalls.some((m) => m.node.matches('main'))`));
await send('Emulation.setEmulatedMedia', { features: [] });

console.log('mat');
await git('/mat');
check('mat: ilk açılışta benchmark çalışmıyor', (await txt('h1')).includes('Solve equations') && await ev(`document.body.textContent.includes('Press solve') && !document.body.textContent.includes('GFLOP/s')`));
check('mat: Newton kökü SSR ile geldi', (await ev(`document.body.textContent.includes('1.5213797068')`)));
check('mat: RK4 doğrulama (e hatası)', await ev(`!!document.querySelector('section svg path')`));
await ev(`(() => { const i = document.querySelector('input[aria-label="Expression"]'); i.value = 'cos(x) * x + 1'; i.dispatchEvent(new Event('input')); })()`);
await sleep(80);
check('mat: ifade yeniden derlendi', (await ev(`document.body.textContent.includes('Math.cos(x)*x')`)));
await ev(`document.querySelector('input[aria-label="Expression"]').form.querySelector('button').click()`);
await sleep(120);
check('mat: özel ifade ölçülür, varsayılan JS ile karşılaştırılmaz', await ev(`document.body.textContent.includes('1,000,000 evals · compiled') && !document.body.textContent.includes('1,000,000 evals · hand-written JS')`));
await ev(`[...document.querySelectorAll('button.ios-cell')].find((b) => b.textContent.includes('Solve ')).click()`);
await sleep(900);
check('mat: çözüm ölçüldü (zaman + kalıntı + GFLOP/s)', (await ev(`[...document.querySelectorAll('.ios-cell-detail')].filter((e) => /ms$/.test(e.textContent.trim())).length >= 1 && document.body.textContent.includes('GFLOP/s')`)));
await ev(`[...document.querySelectorAll('button.ios-cell')].find((b) => b.textContent.includes('Run 400')).click()`);
await sleep(1200);
check('mat: motor vs naif kıyaslaması çalıştı', (await ev(`document.body.textContent.includes('faster')`)) && (await ev(`[...document.querySelectorAll('.ios-cell-detail')].some((e) => /×$/.test(e.textContent.trim()) || e.textContent.includes('×'))`)));

console.log('diğer');
await git('/olmayan-sayfa');
check('404 sayfası', (await txt('h1')) === "This page doesn't exist");
const hatalar = logs.filter((l) => !l.includes('/olmayan-sayfa'));
check('konsolda hata yok', hatalar.length === 0, hatalar.join('\n'));

console.log(`\n${pass} geçti, ${fail} kaldı`);
ws.close();
br.kill();
process.exit(fail ? 1 : 0);
