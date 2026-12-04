import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Kullanım:
//   node test/native-browser.mjs http://127.0.0.1:3110/ribbath     (canlı sunucu)
//   node test/native-browser.mjs --static [distDizini] [onek]       (statik dışa aktarım)
//     varsayılanlar: native-demo/dist ve /ribbath
const target = process.argv[2] ?? 'http://127.0.0.1:3100';
const chrome = [process.env.CHROME_YOLU, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((file) => file && fs.existsSync(file));
if (!chrome) throw new Error('Chrome or Edge is required. Set CHROME_YOLU to its executable.');

const port = 9600 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rib-native-browser-'));
// CHROME_FLAGS: CI runnerlarında sandbox çekirdek kısıtları Chrome'u başlatmadan öldürebilir.
const extraFlags = (process.env.CHROME_FLAGS ?? '').split(/\s+/).filter(Boolean);
const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', ...extraFlags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
// Chrome açılmazsa nedenini görebilmek için stderr'i tut (son ~8 KB).
const chromeLog = [];
browser.stderr?.on('data', (chunk) => { chromeLog.push(chunk); if (chromeLog.length > 16) chromeLog.shift(); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(work, label) {
  for (let attempt = 0; attempt < 130; attempt++) {
    try {
      const value = await work();
      if (value) return value;
    } catch (error) {
      if (attempt === 129) throw error;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function serveExport(directory, prefix = '/ribbath') {
  const root = path.resolve(directory);
  assert.ok(fs.existsSync(path.join(root, 'index.html')), 'Build the prefixed native demo before testing its export');
  const mime = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.wasm': 'application/wasm',
    '.woff2': 'font/woff2',
  };
  return http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = pathname.startsWith(prefix + '/') ? path.resolve(root, '.' + pathname.slice(prefix.length)) : '';
    if (!file.startsWith(root + path.sep) && pathname !== prefix && pathname !== prefix + '/') {
      response.writeHead(404).end();
      return;
    }
    const resolved = file || root;
    const source = fs.statSync(resolved, { throwIfNoEntry: false })?.isDirectory()
      ? path.join(resolved, 'index.html')
      : resolved;
    if (!fs.statSync(source, { throwIfNoEntry: false })?.isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': mime[path.extname(source)] ?? 'application/octet-stream' });
    fs.createReadStream(source).pipe(response);
  });
}

let ws;
let staticServer;
try {
  let base = target.replace(/\/$/, '');
  if (target === '--static') {
    staticServer = serveExport(process.argv[3] ?? 'native-demo/dist', process.argv[4] ?? '/ribbath');
    await new Promise((resolve, reject) => {
      staticServer.once('error', reject);
      staticServer.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${staticServer.address().port}${(process.argv[4] ?? '/ribbath').replace(/\/+$/, '')}`;
  }
  let devtools;
  try {
    devtools = await waitFor(async () => {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      return pages.find((page) => page.type === 'page');
    }, 'browser DevTools');
  } catch (error) {
    browser.kill();
    throw new Error(`Chrome DevTools port ${port} did not open: ${error.message}\nChrome stderr (tail): ${chromeLog.join('') || '(empty)'}`);
  }
  ws = new WebSocket(devtools.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const pending = new Map();
  const errors = [];
  let sequence = 0;
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const result = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) result?.reject(new Error(message.error.message));
      else result?.resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const error = message.params.exceptionDetails;
      errors.push(error.exception?.description ?? error.text);
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  async function shot(name) {
    const folder = process.env.RIB_NATIVE_CAPTURE;
    if (!folder) return;
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name + '.png'), Buffer.from(data, 'base64'));
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: `${base}/ui#reactivity` });
  await waitFor(() => ev(`document.querySelector('[aria-label="Add a worker"]')?.disabled === false`), 'WebAssembly island startup');
  assert.equal(await ev('document.querySelector("main").getAnimations().length'), 0);
  assert.deepEqual(await ev(`[
    document.querySelector('[aria-label="Workers"]').textContent,
    document.querySelector('[aria-label="Tasks per batch"]').textContent
  ]`), ['2', '8']);
  assert.deepEqual(await ev(`(() => {
    const batch = document.querySelector('[aria-label="Tasks per worker"]');
    const unchanged = batch.firstChild;
    document.querySelector('[aria-label="Add a worker"]').click();
    return [batch.firstChild === unchanged, document.querySelector('[aria-label="Tasks per batch"]').textContent];
  })()`), [true, '12']);
  assert.equal(await ev(`(() => {
    const add = document.querySelector('[aria-label="Add a worker"]');
    for (let i = 0; i < 9; i++) add.click();
    return add.disabled && document.querySelector('[aria-label="Workers"]').textContent === '8';
  })()`), true);
  await ev(`document.querySelector('[aria-label="Increase the batch size"]').click()`);
  assert.equal(await ev(`document.querySelector('[aria-label="Tasks per batch"]').textContent`), '40');
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 720, deviceScaleFactor: 1, mobile: true });
  assert.equal(await ev('document.documentElement.scrollWidth === document.documentElement.clientWidth'), true);
  await ev(`document.querySelector('#theme-dark').click(); document.querySelector('#reactivity').scrollIntoView()`);
  await shot('reactivity-mobile');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await ev(`document.querySelector('#theme-light').click(); document.querySelector('#reactivity').scrollIntoView()`);
  await sleep(180);
  await shot('reactivity-desktop');

  await ev(`window.motionCalls = [];
    const nativeAnimate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = nativeAnimate.call(this, frames, options);
      window.motionCalls.push({ id: this.id, frames, options });
      return animation;
    };`);
  assert.deepEqual(await ev(`(() => {
    const toggle = document.getElementById('static-output-toggle');
    const detail = document.getElementById('static-output-detail');
    const before = [detail.hidden, toggle.getAttribute('aria-expanded')];
    toggle.focus();
    return before;
  })()`), [true, 'false']);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.deepEqual(await ev(`[
    document.getElementById('static-output-detail').hidden,
    document.activeElement.getAttribute('aria-expanded'),
    window.motionCalls.at(-1)?.options.duration,
    window.motionCalls.at(-1)?.frames[0].clipPath,
  ]`), [false, 'true', 180, 'inset(0 0 100% 0)']);
  assert.deepEqual(await ev(`(() => {
    const toggle = document.getElementById('static-output-toggle');
    const detail = document.getElementById('static-output-detail');
    toggle.click();
    const closing = [detail.hidden, detail.inert, toggle.getAttribute('aria-expanded'), window.motionCalls.at(-1).options.duration];
    toggle.click();
    return [...closing, detail.inert, toggle.getAttribute('aria-expanded')];
  })()`), [false, true, 'false', 120, false, 'true']);
  await sleep(220);
  assert.equal(await ev('document.getElementById("static-output-detail").hidden'), false);
  await ev("document.getElementById('static-output-toggle').click()");
  await waitFor(() => ev('document.getElementById("static-output-detail").hidden'), 'finished disclosure exit');
  assert.equal(await ev('document.getElementById("static-output-detail").inert'), false);

  await ev(`window.shell = document.querySelector('.topbar');
    [...document.querySelectorAll('.topnav a')].find(link => link.textContent === 'Patterns').click()`);
  await waitFor(() => ev(`document.querySelector('h1')?.textContent === 'Request patterns'`), 'client route commit');
  assert.deepEqual(await ev(`[
    window.shell === document.querySelector('.topbar'),
    document.querySelector('[aria-current="page"]').textContent,
    document.querySelector('#theme-light').checked,
    document.activeElement.id,
    document.title,
    window.motionCalls.at(-1).id,
    window.motionCalls.at(-1).options.duration
  ]`), [true, 'Patterns', true, 'content', 'Request patterns · Ribbath', 'content', 155]);
  await ev('history.back()');
  await waitFor(() => ev(`document.querySelector('[aria-label="Add a worker"]')?.disabled === false`), 'back navigation and island remount');
  assert.equal(await ev(`window.shell === document.querySelector('.topbar') && document.querySelector('[aria-label="Workers"]').textContent === '2'`), true);

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.deepEqual(await ev(`(() => {
    const toggle = document.getElementById('static-output-toggle');
    const detail = document.getElementById('static-output-detail');
    const calls = window.motionCalls.length;
    toggle.click();
    const visible = !detail.hidden;
    toggle.click();
    return [visible, detail.hidden, window.motionCalls.length === calls];
  })()`), [true, true, true]);
  await ev(`(() => {
    window.motionCalls.length = 0;
    const fetchPage = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      if (new URL(url).pathname.endsWith('/patterns')) await new Promise(resolve => setTimeout(resolve, 250));
      return fetchPage(url, options);
    };
    const links = [...document.querySelectorAll('.topnav a')];
    links.find(link => link.textContent === 'Patterns').click();
    links.find(link => link.textContent === 'Overview').click();
  })()`);
  await waitFor(() => ev(`document.querySelector('h1')?.textContent.includes('web in Rust')`), 'newest navigation');
  await sleep(300);
  assert.equal(await ev(`window.shell === document.querySelector('.topbar') && document.querySelector('h1').textContent.includes('web in Rust') && window.motionCalls.length === 0`), true);
  assert.deepEqual(errors, []);
  console.log('Native browser checks passed: WebAssembly updates, 320px layout, keyboard disclosures, interrupted motion, navigation, Back, race cancellation and reduced motion.');
} finally {
  ws?.close();
  browser.kill();
  staticServer?.close();
}
