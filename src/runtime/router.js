// İstemci yönlendiricisi: dosya tabanlı rotalar, sayfa yenilemeden geçiş,
// üzerine gelince ön yükleme ve sunucu verisi (yukle) desteği.
import { yazilabilir } from './index.js';
import { animateMotion, cancelMotion, withoutOutros } from './motion.js';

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
let pageMotion = false;
const dataCache = new Map();
const routeModules = new WeakMap();

function loadRoute(route) {
  let pending = routeModules.get(route);
  if (!pending) {
    pending = route.l();
    routeModules.set(route, pending);
    pending.catch(() => routeModules.delete(route));
  }
  return pending;
}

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

let overlay;
let overlayRequest = 0;

function hataKaldir() {
  overlayRequest++;
  overlay?.hataKaldir();
}

function showError(e, dev) {
  console.error(e);
  if (!dev) return;
  const id = ++overlayRequest;
  import('./dev-overlay.js').then((mod) => {
    overlay = mod;
    if (id === overlayRequest) mod.showError(e);
  }).catch(console.error);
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
    try { if (page) withoutOutros(slot.t, () => page.$destroy()); } catch {}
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

async function render(href, { initialData, scroll = true, animate = true } = {}) {
  const id = ++navId;
  const u = new URL(href, location.href);
  let path;
  try { path = decodeURIComponent(soyma(u.pathname)); } catch { path = soyma(u.pathname); }
  const hit = match(path);
  let Page, veri, Layout;
  try {
    const [mod, data, lmod] = await Promise.all([
      hit ? loadRoute(hit.r) : notFoundLoader ? notFoundLoader() : null,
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
  if (page) {
    cancelMotion(slot.t, 'page');
    withoutOutros(slot.t, () => page.$destroy());
  }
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
  if (animate && pageMotion) {
    const { keyframes = [{ opacity: 0.55 }, {}], ...options } = pageMotion;
    animateMotion(slot.t, keyframes, { duration: 160, ...options, channel: 'page' });
  }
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
  if (!u || (u.pathname === location.pathname && u.search === location.search)) return;
  if (navigator.connection?.saveData) return;
  if (e.relatedTarget instanceof Node && e.target.closest?.('a[href]')?.contains(e.relatedTarget)) return;
  let path;
  try { path = decodeURIComponent(soyma(u.pathname)); } catch { return; }
  const hit = match(path);
  if (hit) {
    loadRoute(hit.r).catch(() => {});
    if (hit.r.v) loadData(u).catch(() => {});
  }
}

export async function start({ sayfalar, duzen, bulunamadi, hata }, { dev = false, motion = false } = {}) {
  TABAN = tabanAl();  routes = sayfalar;
  layoutLoader = duzen;
  notFoundLoader = bulunamadi;
  hataLoader = hata || null;
  devMode = dev;
  pageMotion = motion;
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

  await render(location.href, { initialData, scroll: false, animate: false });
}

// ---- English aliases (global naming)
export { konum as location, git as navigate };
