// Derleyici testleri: node test/derleyici.test.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { compile } from '../src/compiler/index.js';
import { scopeCss } from '../src/compiler/css.js';
import { ribFiles, compileClient, compileSsrAll, scanPages, matchPage, renderDocument, hasBareImport, esbuildIstemci, loadEnv, envTanimlari, envIleDerle } from '../src/server/proje.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const ORNEK = path.join(ROOT, 'ornek');
let gecti = 0, kaldi = 0;
async function test(ad, fn) {
  try { await fn(); gecti++; console.log('  \x1b[32m✓\x1b[0m', ad); }
  catch (e) { kaldi++; console.log('  \x1b[31m✗\x1b[0m', ad, '\n    ', e.message); }
}
const ok = (c, m) => { if (!c) throw new Error(m || 'beklenen koşul sağlanmadı'); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rib-test-'));

console.log('derleyici');
for (const rel of ribFiles(ORNEK)) {
  await test(`istemci derlemesi geçerli JS: ${rel}`, () => {
    const out = path.join(tmp, 'dom', rel + '.mjs');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, compileClient(ORNEK, rel, { build: true }));
    execFileSync(process.execPath, ['--check', out]);
  });
}

await test('reaktif atamalar $$i ile sarılır, yerel gölgeleme sarılmaz', () => {
  const { js } = compile(`<script>let a = 0; function f(a) { a++; } function g() { a += 2; }</script>{a}`);
  ok(js.includes('$$i(1, a += 2)'), 'a += 2 sarılmadı');
  ok(!js.includes('$$i(1, a++)'), 'gölgelenen a sarıldı');
});

await test('bağımlılık maskeleri yalnızca ilgili düğümü günceller', () => {
  const { js } = compile(`<script>let a = 1; let b = 2;</script><p>{a}</p><p>{b}</p>`);
  ok(js.includes('if ($$d & 1) $$st('), 'a için maske 1 yok');
  ok(js.includes('if ($$d & 2) $$st('), 'b için maske 2 yok');
});

await test('statik alt ağaç şablon olarak kaldırılır', () => {
  const { js } = compile(`<div><p>merhaba <b>dünya</b></p></div>`);
  ok(js.includes('$$tpl("<div><p>merhaba <b>dünya</b></p></div>")'), js);
});

await test('CSS kapsamlanır, :global korunur', () => {
  const css = scopeCss('a:hover, ul > li { color: red } :global(body) { margin: 0 } @media (max-width: 1px) { p { x: y } }', 'rib-x');
  ok(css.includes('a.rib-x:hover'), css);
  ok(css.includes('ul.rib-x > li.rib-x'), css);
  ok(css.includes('body{margin: 0}'), css);
  ok(css.includes('@media (max-width: 1px){p.rib-x{x: y}}'), css);
});

await test('hatalı şablon satır numarasıyla raporlanır', () => {
  try { compile('<div>\n  {#if a}\n</div>', { filename: 'X.rib' }); } catch (e) { ok(/X\.rib:3:1/.test(e.message), e.message); return; }
  throw new Error('hata fırlatılmadı');
});

await test('SSR çıktısı metni kaçışlar (XSS)', async () => {
  const { js } = compile(`<script>export let x;</script><p title={x}>{x}</p>`, {
    generate: 'ssr',
    resolveImport: (s) => (s === 'ribbath/ssr' ? pathToFileURL(path.join(ROOT, 'src/runtime/ssr.js')).href : s),
  });
  const f = path.join(tmp, 'xss.mjs');
  fs.writeFileSync(f, js);
  const C = (await import(pathToFileURL(f).href)).default;
  const html = C.render({ x: '<img onerror=1>"' });
  ok(html === '<p title="&lt;img onerror=1&gt;&quot;">&lt;img onerror=1&gt;&quot;</p>', html);
});

await test('store: $isim okunur, atama store.set çağırır', () => {
  const { js } = compile(`<script>import { s } from './s.js'; function f() { $s = $s + 1; $s++; }</script>{$s}`);
  ok(js.includes('$$sub(s,'), 'abonelik yok');
  ok(js.includes('$$ss(s, ($$i('), 'store.set sarmalaması yok:\n' + js);
});

await test('anahtarlı each ve await derlenir', () => {
  const { js } = compile(`<script>let l = []; let p;</script>{#each l as o, i (o.id)}<b>{o.ad}</b>{/each}{#await p}...{:then v}{v}{:catch e}!{/await}`);
  ok(js.includes('$$eachK(') && js.includes('(o, i) => (o.id)'), 'eachK yok');
  ok(js.includes('$$await('), 'await yok');
});

await test('bileşen olayı on:x prop olarak geçer', () => {
  const { js } = compile(`<script>import A from './A.rib'; let n = 0;</script><A on:degisti={(e) => (n = e.detay)} />`);
  ok(js.includes('"$$on:degisti": (e) => ($$i(1, n = e.detay))'), js);
});

console.log('yönlendirme ve SSR');
const project = scanPages(ORNEK);
await test('rotalar dosyalardan çıkarılır', () => {
  const routes = project.pages.map((p) => p.route);
  for (const r of ['/', '/hakkinda', '/blog', '/blog/:id', '/bilesenler']) ok(routes.includes(r), `${r} yok: ${routes}`);
  ok(project.layout === 'sayfalar/_duzen.rib' && project.notFound === 'sayfalar/404.rib');
  ok(matchPage(project.pages, '/blog/merhaba').params.id === 'merhaba');
  ok(matchPage(project.pages, '/blog').page.route === '/blog', 'statik rota dinamikten önce gelmeli');
});

await test('sayfalar sunucuda HTML olarak oluşturulur', async () => {
  const dir = path.join(tmp, 'ssr');
  await compileSsrAll(ORNEK, dir);
  const imp = async (rel) => import(pathToFileURL(path.join(dir, rel + '.js')).href);
  const mod = await imp('sayfalar/blog/[id].rib');
  const veri = await mod.yukle({ params: { id: 'merhaba' } });
  const css = new Map();
  const html = mod.default.render({ veri, params: { id: 'merhaba' } }, css);
  ok(html.includes('<h1') && html.includes('Merhaba Ribbath'), html);
  const L = (await imp('sayfalar/_duzen.rib')).default;
  const full = L.render({ $$slot: () => html }, css);
  ok(full.includes('<nav') && full.includes('Merhaba Ribbath'), full);
  const index = (await imp('sayfalar/index.rib')).default.render({}, css);
  ok(index.includes('Learn Ribbath') && index.includes('1 left'), 'store değeri SSR çıktısında yok: ' + index.slice(0, 400));
  ok(index.includes('Fetch server time') && !index.includes('ios-spinner'), 'sunucu saati ilk istekte boşta olmalı');
});

await test('paralel SSR her isteğin başlığını ve aktif rotasını korur', async () => {
  const ssrDir = path.join(tmp, 'ssr');
  const pageUrl = (rel) => '/' + rel;
  const concurrency = ['/mat', '/bilesenler', '/blog', '/'];
  const results = await Promise.all(concurrency.map((route) => renderDocument({
    ssrDir, project, pageUrl, url: new URL(route, 'http://localhost'),
  })));
  for (const [i, { html, status }] of results.entries()) {
    const route = concurrency[i];
    const title = ['Math · Ribbath', 'Components · darkrib', 'Blog · Ribbath', 'Ribbath — a compiled web language'][i];
    ok(status === 200 && html.includes(`<title>${title}</title>`), `yanlış sayfa başlığı: ${route}`);
    ok(html.includes(`href="${route}"`) && html.match(/<a[^>]*aria-current="page"[^>]*>/g)?.some((link) => link.includes(`href="${route}"`)), `yanlış aktif bağlantı: ${route}`);
  }
});

await test('use:aksiyon aksiyonu $$act ile bağlanır', () => {
  const src = '<script>function vurgu(el, r) { return { update(x) {}, destroy() {} }; } let renk = 1;</script><p use:vurgu={renk}>x</p>';
  const { js } = compile(src);
  ok(js.includes('$$act('), 'use:aksiyon derlenmedi');
  ok(js.includes('.u('), 'parametre güncellemesi yok');
  ok(js.includes('.x();'), 'destroy bağlanmadı');
});

await test('transition:/in:/out: yönergeleri ve değersiz kullanım', () => {
  const src = '<script>let acik = true;</script>{#if acik}<p transition:fade={{ duration: 200 }} in:slide out:fly>m</p>{/if}';
  const { js } = compile(src);
  ok(js.includes('$$trans('), 'transition: derlenmedi');
  ok(js.includes('"fade"'), 'hazır animasyon adı string olarak geçmedi');
  ok(js.includes('"slide"') && js.includes('"fly"'), 'in:/out: adları geçmedi');
  const ssr = compile(src, { generate: 'ssr' }).js;
  ok(!/transition:fade|in:slide|out:fly/.test(ssr), 'SSR çıktısına geçiş niteliği sızdı');
});

await test('{@const} blok kapsamında yerel değer üretir', () => {
  const src = '<script>let a = 1; let b = 2;</script>{#if a}{@const toplam = a + b}<b>{toplam}</b>{/if}';
  const { js } = compile(src);
  ok(js.includes('let toplam ='), '@const yerel değişken üretmedi');
  ok(js.includes('toplam = (a + b)') || js.includes('toplam = a + b'), '@const güncellemesi yok');
  const ssr = compile(src, { generate: 'ssr' }).js;
  ok(ssr.includes('const toplam ='), 'SSR @const üretmedi');
});

await test('animate: anahtarlı listede FLIP bayrağı açar', () => {
  const src = '<script>let l = [1];</script>{#each l as x (x)}<p animate:flip>{x}</p>{/each}';
  const { js } = compile(src);
  ok(/,\s*true\);/.test(js), 'FLIP bayragi $$eachK icin gecmedi');
  ok(!/animate:/.test(js), 'animate: çıktıya sızdı');
});

await test('animasyon parametreleri çıkış için güncellenir, giriş tekrar başlamaz', () => {
  const { js } = compile('<script>let ms = 200;</script><div transition:fly={{duration: ms}}><slot /></div>');
  ok(/\$\$trans\([^\n]+, "both", false\)/.test(js), 'parametre güncellemesi yeniden giriş yapıyor');
  ok(/\$\$rm\([^,]+, \(\) => \{ [^}]+\.d\(\);/.test(js), 'slot temizliği çıkışı beklemiyor');
});

await test('animate: özel FLIP işlevi ve parametreleri hedef öğeye bağlanır', () => {
  const { js } = compile('<script>const reorder = () => ({}); let rows = [];</script>{#each rows as row (row.id)}<i>decor</i><b animate:reorder={{ duration: row.ms }}>{row.id}</b>{/each}');
  ok(/\$\$move\([^,]+, reorder, \(\) => \(\{ duration: row.ms \}\)\)/.test(js), 'FLIP hedefi veya ayarları eksik');
});

await test('bind:group radio ve checkbox gruplarını bağlar', () => {
  const src = '<script>let secim = "a"; let liste = ["x"];</script><input type="radio" value="a" bind:group={secim}><input type="checkbox" value="x" bind:group={liste}>';
  const { js } = compile(src);
  ok(js.includes('=== ("a")') || js.includes('=== (\"a\")'), 'radio: seçili değer eşleşmesi yok');
  ok(js.includes('new Set('), 'checkbox: küme mantığı yok');
  ok(js.includes('.includes('), 'checkbox: başlangıç durumu yok');
});

console.log('npm paketleri ve ortam değişkenleri');

await test('hasBareImport: ribbath import-map ile çözülür, npm paketi sayılmaz', () => {
  ok(!hasBareImport("import { a } from 'ribbath';"), 'ribbath bare sayıldı');
  ok(!hasBareImport("import r from 'ribbath/router';"), 'ribbath/router bare sayıldı');
  ok(!hasBareImport("import { a } from './lib/x.js';"), 'göreli import bare sayıldı');
  ok(!hasBareImport("import { a } from '/_rib/index.js';"), '/_rib bare sayıldı');
  ok(!hasBareImport("const s = 'text from here';"), 'düz metin bare sayıldı');
  ok(hasBareImport("import { parse } from 'acorn';"), 'acorn bare sayılmadı');
  ok(hasBareImport("import 'acorn';"), 'yan etkili import bare sayılmadı');
  ok(hasBareImport("const m = await import('acorn');"), 'dinamik import bare sayılmadı');
});

await test('esbuildIstemci: npm paketini gömer, çalışma zamanı external kalır', async () => {
  const src = "import { yazilabilir } from 'ribbath';\nimport { parse } from 'acorn';\nexport const s = yazilabilir(parse('1'));";
  const out = await esbuildIstemci(src, ROOT);
  ok(/from\s*["']ribbath["']/.test(out), `ribbath external değil:\n${out.slice(0, 200)}`);
  ok(out.length > 1000, 'npm paketi gömülmedi');
  ok(!/from\s*["']acorn["']/.test(out), 'acorn external kaldı');
});

await test('esbuildIstemci: /_rib/* da external (tek çalışma zamanı örneği)', async () => {
  const src = "import { $$component } from '/_rib/index.js';\nimport { parse } from 'acorn';\nexport const x = $$component(() => parse('1'));";
  const out = await esbuildIstemci(src, ROOT);
  ok(out.includes('/_rib/index.js'), `/_rib external değil:\n${out.slice(0, 200)}`);
  ok(!/from\s*["']acorn["']/.test(out), 'acorn external kaldı');
});
await test('.env dosyaları öncelik sırasıyla yüklenir, yalnızca RIB_ öneki tarayıcıya açılır', async () => {
  const d = path.join(tmp, 'env');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, '.env'), 'RIB_ADI=temel\nGIZLI=1\n# yorum\nRIB_TIRNAK="a b"\n');
  fs.writeFileSync(path.join(d, '.env.local'), 'RIB_ADI=yerel\n');
  fs.writeFileSync(path.join(d, '.env.production'), 'RIB_ADI=uretim\n');
  const dev = loadEnv(d, 'development');
  ok(dev.RIB_ADI === 'yerel', `.env.local önceliği yok: ${dev.RIB_ADI}`);
  ok(dev.RIB_TIRNAK === 'a b', 'tırnaklar soyulmadı');
  ok(!('GIZLI' in dev), 'GIZLI tarayıcıya açıldı');
  ok(process.env.GIZLI === '1', 'GIZLI process.env\'e yazılmadı');
  const prod = loadEnv(d, 'production');
  ok(prod.RIB_ADI === 'uretim', `.env.production önceliği yok: ${prod.RIB_ADI}`);
  delete process.env.GIZLI;
});

await test('envIleDerle import.meta.env / process.env referanslarını sabitler', async () => {
  const kod = 'const a = import.meta.env.RIB_API; const b = import.meta.env.PROD; const c = process.env.RIB_API; export { a, b, c };';
  const out = await envIleDerle(kod, envTanimlari({ RIB_API: 'https://x.dev' }, { prod: true }));
  ok(out.includes('"https://x.dev"'), `RIB_API sabitlenmedi:\n${out}`);
  ok(!/import\.meta\.env|process\.env/.test(out), `referans kaldı:\n${out}`);
  ok(/true/.test(out), 'PROD true olmadı');
});

await test('envIleDerle env kullanmayan kodu değiştirmez', async () => {
  const kod = 'export const x = 1;';
  ok((await envIleDerle(kod, envTanimlari({ RIB_A: 'b' }))) === kod, 'kod değişti');
});

await test('istemci için process.env tanımsız anahtarlarda ReferenceError üretmez', async () => {
  const out = await envIleDerle('export const x = process.env.YOK_BOYLE;', envTanimlari({}));
  ok(/var process=/.test(out), `process shim eklenmedi:\n${out}`);
  ok(out.includes('process.env.YOK_BOYLE'), `anahtar korunmadı:\n${out}`);
  // shim olmadan `process` tanımsız olurdu → çalıştırıp doğrula
  const mod = await import('data:text/javascript;base64,' + Buffer.from(out).toString('base64'));
  ok(mod.x === undefined, `beklenen undefined, gelen ${mod.x}`);
});

await test('tanımsız import.meta.env anahtarı TypeError üretmez', async () => {
  const out = await envIleDerle('export const x = import.meta.env.YOK_BOYLE;', envTanimlari({}));
  ok(!/import\.meta\.env/.test(out), `import.meta.env kaldı:\n${out}`);
  const mod = await import('data:text/javascript;base64,' + Buffer.from(out).toString('base64'));
  ok(mod.x === undefined, `beklenen undefined, gelen ${mod.x}`);
});

await test('sunucu (SSR) modunda process shim eklenmez', async () => {
  const out = await envIleDerle('export const x = process.env.RIB_A;', envTanimlari({ RIB_A: 'v' }, { prod: true, processEnv: false }));
  ok(!/var process=/.test(out), 'SSR çıktısına shim sızdı');
  ok(out.includes('process.env.RIB_A'), 'SSR process.env çalışma zamanında kalmalı');
});

await test('taban (basePath): statik href/src öneklenir, dış bağlantı değişmez', () => {
  const src = `<a href="/mat">m</a><img src="/x.png"><a href="https://x/y">d</a><a href="#a">h</a>`;
  const dom = compile(src, { taban: '/ribbath' }).js;
  ok(dom.includes('/ribbath/mat'), 'statik href öneklenmedi');
  ok(dom.includes('/ribbath/x.png'), 'src öneklenmedi');
  ok(dom.includes('https://x/y'), 'dış bağlantı değişti');
  ok(dom.includes('#a'), 'çapa değişti');
  const ssr = compile(src, { generate: 'ssr', taban: '/ribbath' }).js;
  ok(ssr.includes('/ribbath/mat'), 'SSR href öneklenmedi');
  const off = compile(src).js;
  ok(off.includes('/mat') && !off.includes('/ribbath'), 'taban boşken değişmemeli');
});

await test('taban: dinamik href çalışma zamanında $$yol ile öneklenir', () => {
  const { js } = compile(`<script>let u = '/a';</script><a href={u}>x</a>`, { taban: '/ribbath' });
  ok(js.includes('$$yol('), 'dinamik href $$yol ile sarılmadı');
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${gecti} geçti, ${kaldi} kaldı`);
process.exit(kaldi ? 1 : 0);



