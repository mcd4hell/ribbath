// Ribbath çalışma zamanı: derlenmiş bileşenlerin kullandığı küçük DOM yardımcıları.
// Sanal DOM yok; derleyici hangi düğümün ne zaman güncelleneceğini önceden bilir.

export const tarayici = typeof window !== 'undefined';
/** English alias of `tarayici`. */
export const browser = tarayici;

let current = null;
const styles = new Set();
const queue = [];
let pending = false;
let tickWaiters = [];

function flush() {
  let guard = 0;
  for (let k = 0; k < queue.length; k++) {
    if (++guard > 100000) { queue.length = 0; pending = false; throw new Error('Ribbath: sonsuz güncelleme döngüsü'); }
    const c = queue[k];
    c.q = false;
    if (!c.alive) continue;
    let d = c.t();
    if (!d) continue;
    if (c.r) d = c.r(d);
    c.f.u(d);
  }
  queue.length = 0;
  pending = false;
  const w = tickWaiters;
  tickWaiters = [];
  w.forEach((r) => r());
}

function schedule(ctx) {
  queue.push(ctx);
  if (!pending) { pending = true; queueMicrotask(flush); }
}

/** Bekleyen tüm DOM güncellemeleri uygulandığında çözülür. */
export function tick() {
  return new Promise((r) => (pending ? tickWaiters.push(r) : r()));
}

export function onMount(fn) { if (current) current.m.push(fn); }
export function onDestroy(fn) { if (current) current.x.push(fn); }

/**
 * Bileşenden üst bileşene olay gönderir.
 *   const yay = olayYayici();  yay('degisti', deger);
 *   <Bilesen on:degisti={(e) => e.detay} />
 */
export function olayYayici() {
  const c = current;
  return (ad, detay) => {
    const h = c && c.props && c.props['$$on:' + ad];
    if (typeof h === 'function') h({ tur: ad, type: ad, detay, detail: detay });
  };
}
/** English alias of `olayYayici` (Svelte-compatible name). */
export const createEventDispatcher = olayYayici;

// ---- Store'lar: bileşenler arası paylaşılan durum. Bileşende `$sayac` ile otomatik abone olunur.

/** Değiştirilebilir store */
export function yazilabilir(deger, baslat) {
  const aboneler = new Set();
  let dur = null;
  const set = (yeni) => {
    if (!$$ne(deger, yeni)) return;
    deger = yeni;
    for (const f of [...aboneler]) f(deger);
  };
  return {
    set,
    guncelle: (fn) => set(fn(deger)),
    update: (fn) => set(fn(deger)),
    subscribe(f) {
      aboneler.add(f);
      if (aboneler.size === 1 && baslat) dur = baslat(set) || null;
      f(deger);
      return () => {
        aboneler.delete(f);
        if (!aboneler.size && dur) { dur(); dur = null; }
      };
    },
  };
}
export const writable = yazilabilir;

/** Yalnızca okunabilir store: baslat(set) dış kaynaktan değer üretir */
export function okunabilir(deger, baslat) {
  const s = yazilabilir(deger, baslat);
  return { subscribe: s.subscribe };
}
export const readable = okunabilir;

/** Başka store'lardan türetilen store */
export function turetilmis(kaynak, fn, ilk) {
  const tek = !Array.isArray(kaynak);
  const liste = tek ? [kaynak] : kaynak;
  return okunabilir(ilk, (set) => {
    const degerler = [];
    let hazir = 0;
    const hesapla = () => { if (hazir === liste.length) set(fn(tek ? degerler[0] : degerler)); };
    const durdur = liste.map((s, i) => s.subscribe((v) => {
      if (!(i in degerler)) hazir++;
      degerler[i] = v;
      hesapla();
    }));
    return () => durdur.forEach((f) => f());
  });
}
export const derived = turetilmis;

/** Store'un o anki değeri */
export function al(store) {
  let v;
  store.subscribe((x) => (v = x))();
  return v;
}
export const get = al;

export function $$sub(store, fn) {
  if (!store || typeof store.subscribe !== 'function') throw new Error('Ribbath: $ ön eki yalnızca store\'larla kullanılabilir');
  const u = store.subscribe(fn);
  return typeof u === 'function' ? u : () => u.unsubscribe();
}
export function $$ss(store, v) {
  store.set(v);
  return v;
}

/** Sayfa başlığını ayarlar (sunucuda da çalışır). */
export function baslik(metin) {
  if (tarayici) document.title = metin;
  else globalThis.__ribBaslik = metin;
}
/** English alias of `baslik`. */
export const title = baslik;

export function $$component(setup, css, id) {
  const C = function ({ target, anchor = null, props = {} } = {}) {
    if (css && tarayici && !styles.has(id)) {
      styles.add(id);
      if (!document.querySelector(`style[data-rib="${id}"]`)) {
        const s = document.createElement('style');
        s.dataset.rib = id;
        s.textContent = css;
        document.head.appendChild(s);
      }
    }
    const ctx = { dirty: 0, q: false, f: null, r: null, p: null, m: [], x: [], alive: true, props };
    ctx.i = (m, v) => {
      ctx.dirty |= m;
      if (ctx.f && !ctx.q) { ctx.q = true; schedule(ctx); }
      return v;
    };
    ctx.t = () => { const d = ctx.dirty; ctx.dirty = 0; return d; };
    const prev = current;
    current = ctx;
    let frag;
    try {
      const mount = setup(props, ctx);
      if (ctx.r) ctx.r(-1);
      ctx.dirty = 0;
      frag = mount(target, anchor);
    } finally {
      current = prev;
    }
    ctx.f = frag;
    // kurulum sırasında (ör. alt bileşen olayıyla) kirlenen durum varsa uygula
    if (ctx.dirty) { ctx.q = true; schedule(ctx); }
    if (ctx.m.length) {
      queueMicrotask(() => {
        if (!ctx.alive) return;
        for (const fn of ctx.m) { const r = fn(); if (typeof r === 'function') ctx.x.push(r); }
      });
    }
    return {
      $set(p) { Object.assign(ctx.props, p); if (ctx.p) ctx.p(p); },
      $destroy() {
        if (!ctx.alive) return;
        ctx.alive = false;
        frag.d();
        for (const fn of ctx.x) fn();
      },
    };
  };
  C.$$rib = true;
  return C;
}

/** Bir bileşeni bir DOM öğesine bağlar. */
export function mount(Component, { target, anchor = null, props = {} }) {
  return Component({ target, anchor, props });
}

// ---- DOM yardımcıları (derleyici çıktısı tarafından kullanılır)
export const $$el = (n, svg) => (svg ? document.createElementNS('http://www.w3.org/2000/svg', n) : document.createElement(n));
export const $$tx = (s) => document.createTextNode(s);
export const $$cm = () => document.createTextNode('');
export const $$ins = (t, n, a) => t.insertBefore(n, a || null);
export function $$rm(n) {
  if (n && typeof n.__ribOut === 'function') { const out = n.__ribOut; n.__ribOut = null; out(() => __ribRm(n)); return; }
  __ribRm(n);
}
function __ribRm(n) { if (n.parentNode) n.parentNode.removeChild(n); }
export const $$s = (v) => (v == null ? '' : '' + v);
export const $$num = (v) => (v === '' ? null : +v);
export const $$cls = (v, sc) => (v == null || v === false ? sc : sc ? v + ' ' + sc : '' + v);
/** URL tabanı (basePath) — kök-göreli yolları önekler. Sunucu belgeye globalThis.__ribTaban yazar. */
export const $$yol = (v) => {
  if (v == null || typeof v !== 'string' || !v.startsWith('/') || v.startsWith('//')) return v;
  const t = globalThis.__ribTaban ? String(globalThis.__ribTaban).replace(/\/+$/, '') : '';
  return !t || v === t || v.startsWith(t + '/') ? v : t + v;
};
export const $$ne = (a, b) => a !== b || (a !== null && typeof a === 'object') || typeof a === 'function';

export function $$st(t, v) {
  v = $$s(v);
  if (t.data !== v) t.data = v;
}

export function $$attr(n, k, v) {
  if (v == null || v === false) n.removeAttribute(k);
  else {
    v = v === true ? '' : '' + v;
    if (n.getAttribute(k) !== v) n.setAttribute(k, v);
  }
}

export function $$prop(n, k, v) {
  if (n[k] !== v) n[k] = v;
}

export function $$on(n, ev, fn, flags = 0) {
  if (typeof fn !== 'function') return;
  const h = flags & 7
    ? (e) => {
        if (flags & 4 && e.target !== n) return;
        if (flags & 1) e.preventDefault();
        if (flags & 2) e.stopPropagation();
        return fn(e);
      }
    : fn;
  n.addEventListener(ev, h, flags & 56 ? { once: !!(flags & 8), capture: !!(flags & 16), passive: !!(flags & 32) } : undefined);
}

/** Statik alt ağaçlar bir kez ayrıştırılır, sonra klonlanır (createElement zincirinden hızlı). */
export function $$tpl(html, svg) {
  let node;
  return () => {
    if (!node) {
      const t = document.createElement('template');
      t.innerHTML = svg ? `<svg>${html}</svg>` : html;
      node = svg ? t.content.firstChild.firstChild : t.content.firstChild;
    }
    return node.cloneNode(true);
  };
}

export function $$mount(C, t, a, props) {
  return C({ target: t, anchor: a, props });
}

export function $$if(t, a, select, facs, mask) {
  let i = select();
  let b = i >= 0 ? facs[i](t, a) : null;
  return {
    u(d) {
      if (d & mask) {
        const ni = select();
        if (ni !== i) {
          if (b) b.d();
          i = ni;
          b = i >= 0 ? facs[i](t, a) : null;
          return;
        }
      }
      if (b) b.u(d);
    },
    d() { if (b) b.d(); },
  };
}

const toArr = (v) => (v == null ? [] : Array.isArray(v) ? v : Array.from(v));

export function $$each(t, a, get, fac, mask, elseFac) {
  let list = toArr(get());
  let blocks = list.map((v, k) => fac(t, a, v, k));
  let els = !list.length && elseFac ? elseFac(t, a) : null;
  return {
    u(d) {
      if (d & mask) {
        list = toArr(get());
        const n = list.length;
        for (let k = 0; k < n; k++) {
          if (k < blocks.length) blocks[k].u(d, list[k], k);
          else blocks[k] = fac(t, a, list[k], k);
        }
        for (let k = n; k < blocks.length; k++) blocks[k].d();
        blocks.length = n;
        if (n && els) { els.d(); els = null; }
        else if (!n && elseFac && !els) els = elseFac(t, a);
        else if (els) els.u(d);
      } else {
        for (let k = 0; k < blocks.length; k++) blocks[k].u(d, list[k], k);
        if (els) els.u(d);
      }
    },
    d() {
      for (const b of blocks) b.d();
      if (els) els.d();
    },
  };
}

/**
 * Anahtarlı liste: öğeler anahtarlarına göre eşlenir, DOM düğümleri yeniden
 * oluşturulmak yerine taşınır (sıralama, araya ekleme, silme).
 */
export function $$eachK(t, a, get, fac, mask, elseFac, keyFn, flip) {
  let map = new Map();
  let order = [];
  let els = null;
  const make = (v, k, before) => {
    const s = $$cm(), e = $$cm();
    t.insertBefore(s, before);
    t.insertBefore(e, before);
    return { s, e, f: fac(t, e, v, k) };
  };
  const remove = (b) => {
    b.f.d();
    $$rm(b.s);
    $$rm(b.e);
  };
  const move = (b, before) => {
    let n = b.s;
    for (;;) {
      const next = n.nextSibling;
      t.insertBefore(n, before);
      if (n === b.e) break;
      n = next;
    }
  };
  const ilkOge = (b) => {
    let n = b.s.nextSibling;
    while (n && n !== b.e) {
      if (n.nodeType === 1) return n;
      n = n.nextSibling;
    }
    return null;
  };
  const build = (list) => {
    // FLIP: ölç → taşı → ters çevir → oynat
    const once = flip ? new Map() : null;
    if (flip) for (const b of order) { const el = ilkOge(b); if (el) once.set(b, el.getBoundingClientRect()); }
    const next = new Map();
    const nextOrder = [];
    list.forEach((v, k) => {
      let key = keyFn(v, k);
      if (next.has(key)) key = { tekrar: key, k }; // yinelenen anahtar: yeni blok
      let b = map.get(key);
      if (b) map.delete(key); else b = null;
      next.set(key, b);
      nextOrder.push([key, v, k]);
    });
    for (const b of map.values()) remove(b);
    // sondan başa: her bloğu bir sonrakinin önüne yerleştir
    let before = a;
    const blocks = new Array(nextOrder.length);
    for (let i = nextOrder.length - 1; i >= 0; i--) {
      const [key, v, k] = nextOrder[i];
      let b = next.get(key);
      if (!b) { b = make(v, k, before); next.set(key, b); }
      else {
        if (b.e.nextSibling !== before) move(b, before);
        b.v = v; b.k = k; b.yeni = true;
      }
      blocks[i] = b;
      before = b.s;
    }
    map = next;
    order = blocks;
    if (flip) {
      for (const b of order) {
        const el = ilkOge(b);
        const r0 = once.get(b);
        if (!el || !r0) continue;
        const r1 = el.getBoundingClientRect();
        const dx = r0.left - r1.left;
        const dy = r0.top - r1.top;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          try {
            el.animate(
              [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
              { duration: 220, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
            );
          } catch {}
        }
      }
    }
  };
  build(toArr(get()));
  if (!order.length && elseFac) els = elseFac(t, a);
  return {
    u(d) {
      if (d & mask) {
        const list = toArr(get());
        build(list);
        for (const b of order) if (b.yeni) { b.yeni = false; b.f.u(d, b.v, b.k); }
        if (order.length && els) { els.d(); els = null; }
        else if (!order.length && elseFac && !els) els = elseFac(t, a);
        else if (els) els.u(d);
      } else {
        for (const b of order) b.f.u(d, b.v, b.k);
        if (els) els.u(d);
      }
    },
    d() {
      for (const b of order) remove(b);
      if (els) els.d();
    },
  };
}

/** {#await söz}…{:then değer}…{:catch hata}…{/await} */
export function $$await(t, a, get, pf, tf, cf, mask) {
  let p = {}, b = null, tok = 0;
  const show = (f, v) => {
    if (b) b.d();
    b = f ? f(t, a, v, 0) : null;
  };
  const run = () => {
    const np = get();
    if (np === p) return false;
    p = np;
    const my = ++tok;
    if (np && typeof np.then === 'function') {
      show(pf);
      np.then(
        (v) => { if (my === tok) show(tf, v); },
        (e) => { if (my === tok) { show(cf, e); if (!cf) console.error(e); } },
      );
    } else show(tf, np);
    return true;
  };
  run();
  return {
    u(d) {
      if (d & mask && run()) return;
      if (b) b.u(d);
    },
    d() { tok++; if (b) b.d(); b = null; },
  };
}

export function $$slot(t, a, s) {
  if (!s) return { d() {} };
  const f = s.m(t, a);
  s.i = f;
  return { d() { f.d(); s.i = null; } };
}

export function $$html(t, a, v) {
  let nodes = [];
  const set = (v) => {
    for (const n of nodes) $$rm(n);
    const tp = document.createElement('template');
    tp.innerHTML = $$s(v);
    nodes = [...tp.content.childNodes];
    for (const n of nodes) t.insertBefore(n, a);
  };
  set(v);
  let last = v;
  return {
    u(v) { if (v !== last) { last = v; set(v); } },
    d() { for (const n of nodes) $$rm(n); },
  };
}

/** use:aksiyon={param} � Svelte tarz� aksiyon.
 *  fn(node, param) -> { update(p)?, destroy()? } ; parametre de�i�ince update �a�r�l�r. */
export function $$act(node, fn, param) {
  const r = typeof fn === 'function' ? fn(node, param) || {} : {};
  return {
    u(p) { if (typeof r.update === 'function') r.update(p); },
    x() { if (typeof r.destroy === 'function') r.destroy(); },
  };
}


// ---- Geçiş animasyonları: transition:ad={p} / in:ad={p} / out:ad={p}
//     Hazır: fade, slide, fly, scale, blur. Özel: fn(el, params) -> { duration, easing, keyframes, delay }
const __ease = 'cubic-bezier(0.4, 0, 0.2, 1)';
function __kf(name, el, params) {
  const p = params || {};
  switch (name) {
    case 'fade': return { kf: [{ opacity: 0 }, { opacity: 1 }], css0: {}, css1: {} };
    case 'slide': {
      const axis = p.axis === 'x' ? 'X' : 'Y';
      const d = p.x ?? p.y ?? (axis === 'X' ? '-100%' : '-100%');
      return { kf: [{ transform: `translate${axis}(${d})`, opacity: 0 }, { transform: `translate${axis}(0)`, opacity: 1 }] };
    }
    case 'fly': {
      const x = p.x ?? 0, y = p.y ?? 0;
      return { kf: [{ transform: `translate(${x}px, ${y}px)`, opacity: p.opacity ?? 0 }, { transform: 'translate(0, 0)', opacity: 1 }] };
    }
    case 'scale': return { kf: [{ transform: `scale(${p.start ?? 0.8})`, opacity: 0 }, { transform: 'scale(1)', opacity: 1 }] };
    case 'blur': return { kf: [{ filter: `blur(${p.amount ?? 5}px)`, opacity: 0 }, { filter: 'blur(0)', opacity: 1 }] };
    default: return { kf: [{ opacity: 0 }, { opacity: 1 }] };
  }
}

/** transition:ad={p} / in:ad={p} / out:ad={p}. mode: 'in' | 'out' | 'both' */
export function $$trans(el, name, params, mode = 'both') {
  if (!el || typeof el.animate !== 'function') return;
  const p = params || {};
  const custom = typeof name === 'function' ? (name(el, p) || {}) : null;
  const name2 = typeof name === 'string' ? name : null;
  const base = custom || __kf(name2, el, p);
  let kf = base.keyframes || base.kf || [{ opacity: 0 }, { opacity: 1 }];
  const duration = custom?.duration ?? p.duration ?? 400;
  const easing = custom?.easing ?? p.easing ?? __ease;
  const delay = custom?.delay ?? p.delay ?? 0;
  const opts = { duration, easing, delay, fill: 'both' };
  if (mode === 'in' || mode === 'both') {
    // append'ten sonra çalış
    const run = () => { try { el.animate(kf, opts); } catch {} };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else queueMicrotask(run);
  }
  if (mode === 'out' || mode === 'both') {
    el.__ribOut = (cb) => {
      let done = false;
      const finish = () => { if (done) return; done = true; cb(); };
      try {
        const a = el.animate([...kf].reverse(), { ...opts, delay: 0 });
        a.onfinish = finish;
        a.oncancel = finish;
        // güvenlik: duration+delay+50ms sonra kaldır
        setTimeout(finish, duration + delay + 50);
      } catch { finish(); }
    };
  }
}

// ---- Liquid Glass ----------------------------------------------------------
// Apple'ın iOS 26 cam efekti: SVG yer değiştirme haritası + backdrop-filter.
// Yöntem: nikdelvin/liquid-glass (MIT) — https://github.com/nikdelvin/liquid-glass
// Bir öğeye `class="liquid"` ver; gerisini bu kod yapar (ölçü, kenar kırılması,
// renk ayrışması, yeniden boyutlandırma). Desteklenmezse CSS yedeği devreye girer.

const __lgDestek = (() => {
  if (!tarayici) return false;
  try {
    const t = document.createElement('div');
    t.style.cssText = 'backdrop-filter:url(#x)';
    return t.style.backdropFilter === 'url(#x)' || t.style.backdropFilter === 'url("#x")';
  } catch {
    return false;
  }
})();

function __lgHarita({ width, height, radius, depth }) {
  const d = Math.max(1, Math.min(depth, Math.min(width, height) / 4));
  const svg = `<svg height="${height}" width="${width}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <style>.mix{mix-blend-mode:screen}</style>
    <defs>
      <linearGradient id="Y" x1="0" x2="0" y1="${Math.ceil((radius / height) * 15)}%" y2="${Math.floor(100 - (radius / height) * 15)}%">
        <stop offset="0%" stop-color="#0F0"/><stop offset="100%" stop-color="#000"/>
      </linearGradient>
      <linearGradient id="X" x1="${Math.ceil((radius / width) * 15)}%" x2="${Math.floor(100 - (radius / width) * 15)}%" y1="0" y2="0">
        <stop offset="0%" stop-color="#F00"/><stop offset="100%" stop-color="#000"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" height="${height}" width="${width}" fill="#808080"/>
    <g filter="blur(2px)">
      <rect x="0" y="0" height="${height}" width="${width}" fill="#000080"/>
      <rect x="0" y="0" height="${height}" width="${width}" fill="url(#Y)" class="mix"/>
      <rect x="0" y="0" height="${height}" width="${width}" fill="url(#X)" class="mix"/>
      <rect x="${d}" y="${d}" height="${height - 2 * d}" width="${width - 2 * d}" fill="#808080" rx="${radius}" ry="${radius}" filter="blur(${d}px)"/>
    </g>
  </svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function __lgFiltre({ width, height, radius, depth, strength, cab }) {
  const harita = __lgHarita({ width, height, radius, depth });
  const svg = `<svg height="${height}" width="${width}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="displace" color-interpolation-filters="sRGB">
        <feImage x="0" y="0" height="${height}" width="${width}" href="${harita}" result="d"/>
        <feDisplacementMap transform-origin="center" in="SourceGraphic" in2="d" scale="${strength + cab * 2}" xChannelSelector="R" yChannelSelector="G"/>
        <feColorMatrix type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="dr"/>
        <feDisplacementMap in="SourceGraphic" in2="d" scale="${strength + cab}" xChannelSelector="R" yChannelSelector="G"/>
        <feColorMatrix type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="dg"/>
        <feDisplacementMap in="SourceGraphic" in2="d" scale="${strength}" xChannelSelector="R" yChannelSelector="G"/>
        <feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="db"/>
        <feBlend in="dr" in2="dg" mode="screen"/>
        <feBlend in2="db" mode="screen"/>
      </filter>
    </defs>
  </svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg) + '#displace';
}

/** Öğeyi sıvı cam yapar. `class="liquid"` otomatik olarak uygulanır. */
export function liquid(node, secenek) {
  const o = { depth: 10, strength: 90, cab: 2, blur: 0, saturate: 1.6, brightness: 1.08, ...(secenek || {}) };
  node.__lgAyar = o;
  if (node.__lgKur) {
    if (node.__lgCiz) node.__lgCiz();
    return {};
  }
  const ciz = () => {
    if (!__lgDestek) return;
    const a = node.__lgAyar;
    const r = node.getBoundingClientRect();
    const width = Math.round(r.width);
    const height = Math.round(r.height);
    if (width < 8 || height < 8) return;
    const radius = Math.min(parseFloat(getComputedStyle(node).borderRadius) || 0, Math.min(width, height) / 2);
    const imza = width + 'x' + height + ':' + Math.round(radius) + ':' + a.depth + ':' + a.strength + ':' + a.cab + ':' + a.blur;
    if (node.__lgImza === imza) return;
    node.__lgImza = imza;
    const f = `blur(${a.blur / 2}px) url('${__lgFiltre({ width, height, radius, depth: a.depth, strength: a.strength, cab: a.cab })}') blur(${a.blur}px) brightness(${a.brightness}) saturate(${a.saturate})`;
    node.style.webkitBackdropFilter = f;
    node.style.backdropFilter = f;
  };
  node.__lgCiz = ciz;
  node.__lgKur = true;
  ciz();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(ciz);
    ro.observe(node);
    node.__lgRO = ro;
  }
  return {
    destroy() {
      if (node.__lgRO) node.__lgRO.disconnect();
      node.__lgRO = null;
      node.__lgKur = false;
      node.__lgImza = null;
    },
  };
}

if (tarayici) {
  let __lgZaman = 0;
  const __lgTara = () => {
    __lgZaman = 0;
    for (const el of document.querySelectorAll('.liquid')) {
      const sayi = (ad, varsayilan) => {
        const v = parseFloat(el.dataset[ad]);
        return Number.isFinite(v) ? v : varsayilan;
      };
      liquid(el, {
        depth: sayi('lgDepth', 10),
        strength: sayi('lgStrength', 90),
        cab: sayi('lgCab', 2),
        blur: sayi('lgBlur', 0),
        saturate: sayi('lgSaturate', 1.6),
        brightness: sayi('lgBrightness', 1.08),
      });
    }
  };
  const __lgPlan = () => { if (!__lgZaman) __lgZaman = requestAnimationFrame(__lgTara); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', __lgPlan);
  else __lgPlan();
  addEventListener('resize', __lgPlan, { passive: true });
  try {
    new MutationObserver(__lgPlan).observe(document.documentElement, { childList: true, subtree: true });
  } catch {}
}

