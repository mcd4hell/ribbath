// İstemci yönlendiricisi: dosya tabanlı rotalar, sayfa yenilemeden geçiş,
// üzerine gelince ön yükleme ve sunucu verisi (yukle) desteği.
import { yazilabilir } from './index.js';

/** Geçerli adres (URL). Bileşenlerde: import { konum } from 'ribbath/router'; ... $konum.pathname */
export const konum = yazilabilir(typeof location !== 'undefined' ? new URL(location.href) : null);

// URL tabanı (basePath): sunucu <head> içinde globalThis.__ribTaban yazar (ör. "/ribbath").
const tabanAl = () => (typeof globalThis !== 'undefined' && globalThis.__ribTaban ? String(globalThis.__ribTaban).replace(/\/+$/, '') : '');
let TABAN = tabanAl();
/** Tabanı yoldan ayıklar: "/ribbath/mat" -> "/mat" */
const soyma = (pathname) => (TABAN && (pathname === TABAN || pathname.startsWith(TABAN + '/')) ? pathname.slice(TABAN.length) || '/' : pathname);
/** Bağlantıya tabanı ekler (zaten tabanlıysa dokunmaz). */
const ekle = (href) => {
  if (!TABAN) return href;
  const u = new URL(href, location.href);
  if (u.pathname === TABAN || u.pathname.startsWith(TABAN + '/')) return u.href;
  u.pathname = TABAN + u.pathname;
  return u.href;
};
/** Sayfaya gösterilen URL: taban ayıklanmış (Next.js pathname davranışı). */
const gorunum = (u) => {
  if (!TABAN) return u;
  const k = new URL(u.href);
  k.pathname = soyma(u.pathname);
  return k;
};

let routes = [];
let layoutLoader = null, notFoundLoader = null, hataLoader = null;
let app, slot = null, layoutInst = null, page = null;
let navId = 0;
let devMode = false;
const dataCache = new Map();

function match(path) {
  for (const r of routes) {
    const m = r.re.exec(path);
    if (m) {
      const params = {};
      r.k.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { r, params };
    }
  }
  return null;
}

const dataUrl = (u) => `${TABAN}/_rib/veri${soyma(u.pathname) === '/' ? '/index' : soyma(u.pathname).replace(/\/$/, '')}.json${u.search}`;

async function loadData(u) {
  const key = u.pathname + u.search;
  if (dataCache.has(key)) return dataCache.get(key);
  const p = fetch(dataUrl(u), { headers: { accept: 'application/json' } }).then(async (res) => {
    if (!res.ok) throw new Error(`Veri yüklenemedi (${res.status})`);
    return (await res.json()).veri;
  });
  dataCache.set(key, p);
  p.catch(() => dataCache.delete(key));
  return p;
}

// ---- geliştirme hata katmanı (dev-only, Shadow DOM: sayfanın CSS'i sızmaz)

let hataHost = null;
let hataDinleyici = false;

function hataKaldir() {
  if (hataHost) { hataHost.remove(); hataHost = null; }
}

function showError(e, dev) {
  console.error(e);
  if (!dev) return;
  hataKaldir();

  const mesaj = e && (e.message || e) ? String(e.message || e) : 'Bilinmeyen hata';
  const yigin = e && e.stack ? String(e.stack) : '';

  const host = document.createElement('div');
  host.id = '__rib_hata';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
  const sr = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial }
    .katman { position: fixed; inset: 0; display: flex; align-items: flex-start; justify-content: center;
      padding: 4vh 16px; background: rgba(8,4,6,.82); backdrop-filter: blur(8px);
      font: 14px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow: auto; }
    .kutu { width: 100%; max-width: 1080px; background: #1b0d10; color: #ffd9de;
      border: 1px solid #4a1f26; border-radius: 14px; box-shadow: 0 24px 80px rgba(0,0,0,.6); overflow: hidden; }
    .bas { display: flex; align-items: center; gap: 10px; padding: 12px 14px;
      background: #2a1216; border-bottom: 1px solid #4a1f26; }
    .bas strong { color: #ff8f9b; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; }
    .bas .nokta { width: 9px; height: 9px; border-radius: 50%; background: #ff4d5e; box-shadow: 0 0 12px #ff4d5e; }
    .bas .bosluk { flex: 1 }
    .bas button { all: unset; cursor: pointer; color: #ffb3bd; padding: 2px 9px; border-radius: 7px;
      font-size: 15px; line-height: 1; }
    .bas button:hover { background: #4a1f26; color: #fff }
    .govde { padding: 18px 20px 20px }
    .mesaj { margin: 0 0 16px; font-size: 17px; line-height: 1.4; color: #fff; font-weight: 600;
      white-space: pre-wrap; word-break: break-word }
    pre { margin: 0; padding: 14px 16px; background: #120709; border: 1px solid #33161b;
      border-radius: 10px; color: #e7b3bb; font: 12.5px/1.65 inherit; white-space: pre-wrap;
      word-break: break-word; max-height: 52vh; overflow: auto }
    .ipucu { margin-top: 14px; color: #a1737b; font-size: 12px }
    .ipucu kbd { background: #2a1216; border: 1px solid #4a1f26; border-radius: 5px; padding: 1px 5px; color: #ffb3bd }
  `;

  const katman = document.createElement('div'); katman.className = 'katman';
  const kutu = document.createElement('div'); kutu.className = 'kutu';
  const bas = document.createElement('div'); bas.className = 'bas';
  const nokta = document.createElement('span'); nokta.className = 'nokta';
  const baslik = document.createElement('strong'); baslik.textContent = 'Ribbath · hata';
  const bosluk = document.createElement('span'); bosluk.className = 'bosluk';
  const kapat = document.createElement('button');
  kapat.type = 'button'; kapat.textContent = '✕'; kapat.title = 'Kapat (Esc)';
  kapat.setAttribute('aria-label', 'Hatayı kapat');
  kapat.onclick = hataKaldir;
  bas.append(nokta, baslik, bosluk, kapat);

  const govde = document.createElement('div'); govde.className = 'govde';
  const p = document.createElement('p'); p.className = 'mesaj'; p.textContent = mesaj;
  govde.appendChild(p);
  if (yigin) {
    const pre = document.createElement('pre');
    // İlk satır zaten mesaj → yığında tekrar etme
    const satirlar = yigin.split('\n');
    pre.textContent = (satirlar[0].includes(mesaj) ? satirlar.slice(1) : satirlar).join('\n').trim() || yigin;
    govde.appendChild(pre);
  }
  const ipucu = document.createElement('div'); ipucu.className = 'ipucu';
  ipucu.innerHTML = '<kbd>Esc</kbd> ile kapat · dosyayı kaydedince sayfa yenilenir';
  govde.appendChild(ipucu);

  kutu.append(bas, govde);
  katman.appendChild(kutu);
  katman.addEventListener('click', (ev) => { if (ev.target === katman) hataKaldir(); });
  sr.append(style, katman);
  document.body.appendChild(host);
  hataHost = host;

  if (!hataDinleyici) {
    hataDinleyici = true;
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hataKaldir(); });
  }
}

function kurYerlesim(Layout) {
  if (slot) return;
  // Sunucudan gelen HTML'i aynı karede istemci DOM'u ile değiştir (titreme yok).
  app.textContent = '';
  if (Layout) {
    const s = { m: (t, a) => { slot = { t, a }; return { u() {}, d() {} }; }, i: null };
    layoutInst = Layout({ target: app, props: { $$slot: s } });
  }
  if (!slot) slot = { t: app, a: null };
}

/** Üretimde `hata.rib` varsa onu, yoksa (veya geliştirmede) katmanı gösterir. */
async function hataGoster(e) {
  console.error(e);
  if (devMode || !hataLoader) { showError(e, devMode); return; }
  let H;
  try { H = (await hataLoader()).default; } catch { showError(e, false); return; }
  if (!H) { showError(e, false); return; }
  try {
    let Layout;
    if (!slot && layoutLoader) { try { Layout = (await layoutLoader()).default; } catch {} }
    kurYerlesim(Layout);
    try { if (page) page.$destroy(); } catch {}
    page = null;
    page = H({
      target: slot.t,
      anchor: slot.a,
      props: { hata: { mesaj: String((e && (e.message || e)) || 'Bilinmeyen hata'), yigin: String((e && e.stack) || '') } },
    });
    hataKaldir();
    window.scrollTo(0, 0);
  } catch (e2) {
    showError(e2, devMode);
  }
}

async function render(href, { initialData, scroll = true } = {}) {
  const id = ++navId;
  const u = new URL(href, location.href);
  let path;
  try { path = decodeURIComponent(soyma(u.pathname)); } catch { path = soyma(u.pathname); }
  const hit = match(path);
  let Page, veri, Layout;
  try {
    const [mod, data, lmod] = await Promise.all([
      hit ? hit.r.l() : notFoundLoader ? notFoundLoader() : null,
      hit && hit.r.v ? (initialData !== undefined ? initialData : loadData(u)) : undefined,
      !slot && layoutLoader ? layoutLoader() : null,
    ]);
    Page = mod && mod.default;
    veri = data;
    Layout = lmod && lmod.default;
  } catch (e) {
    if (id === navId) await hataGoster(e);
    return;
  }
  if (id !== navId) return;
  konum.set(gorunum(u));
  if (page) page.$destroy();
  page = null;
  kurYerlesim(Layout);
  const props = { params: hit ? hit.params : {}, url: u, veri };
  try {
    if (Page) page = Page({ target: slot.t, anchor: slot.a, props });
    else {
      const t = document.createTextNode('404 · Sayfa bulunamadı');
      slot.t.insertBefore(t, slot.a);
      page = { $destroy: () => t.remove() };
    }
  } catch (e) {
    await hataGoster(e);
    return;
  }
  if (scroll) {
    if (u.hash) document.getElementById(decodeURIComponent(u.hash.slice(1)))?.scrollIntoView();
    else window.scrollTo(0, 0);
  }
  hataKaldir();
}

/** Programatik gezinme. */
export function git(href, { degistir = false } = {}) {
  history[degistir ? 'replaceState' : 'pushState'](null, '', ekle(href));
  return render(href);
}

function linkFrom(e) {
  const a = e.target && e.target.closest && e.target.closest('a[href]');
  if (!a || a.target || a.hasAttribute('download') || a.getAttribute('rel') === 'external') return null;
  const u = new URL(a.href, location.href);
  return u.origin === location.origin ? u : null;
}

function prefetch(e) {
  const u = linkFrom(e);
  if (!u) return;
  let path;
  try { path = decodeURIComponent(soyma(u.pathname)); } catch { return; }
  const hit = match(path);
  if (hit) {
    hit.r.l().catch(() => {});
    if (hit.r.v) loadData(u).catch(() => {});
  }
}

export async function start({ sayfalar, duzen, bulunamadi, hata }, { dev = false } = {}) {
  TABAN = tabanAl();  routes = sayfalar;
  layoutLoader = duzen;
  notFoundLoader = bulunamadi;
  hataLoader = hata || null;
  devMode = dev;
  app = document.getElementById('app');

  if (dev) {
    // Bileşen içinde fırlayan hatalar da katmanda görünsün.
    addEventListener('error', (e) => { if (e.error) showError(e.error, true); });
    addEventListener('unhandledrejection', (e) => { if (e.reason) showError(e.reason, true); });
  }

  let initialData;
  const el = document.getElementById('__rib_veri');
  if (el) { try { initialData = JSON.parse(el.textContent).veri; } catch {} }

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const u = linkFrom(e);
    if (!u) return;
    if (u.pathname === location.pathname && u.search === location.search && u.hash) return;
    e.preventDefault();
    git(u.href);
  });
  addEventListener('popstate', () => render(location.href, { scroll: false }));
  document.addEventListener('mouseover', prefetch, { passive: true });
  document.addEventListener('touchstart', prefetch, { passive: true });
  document.addEventListener('focusin', prefetch);
  // Ekran içi prefetch: viewport'a girip çıkan linkler için rota modülü + veri önceden yüklenir.
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        const u = linkFrom(e.target);
        if (u) {
          let path;
          try { path = decodeURIComponent(soyma(u.pathname)); } catch { continue; }
          const hit = match(path);
          if (hit) { hit.r.l().catch(() => {}); if (hit.r.v) loadData(u).catch(() => {}); }
        }
        try { io.unobserve(e.target); } catch {}
      }
    }, { rootMargin: '600px 0px' });
    const takip = (root) => {
      root.querySelectorAll('a[href]').forEach((a) => { if (!a.dataset.ribOn) { a.dataset.ribOn = '1'; io.observe(a); } });
    };
    takip(document.body);
    const mO = new MutationObserver(() => takip(document.body));
    mO.observe(document.body, { childList: true, subtree: true });
  }

  await render(location.href, { initialData, scroll: false });
}

// ---- English aliases (global naming)
export { konum as location, git as navigate };
