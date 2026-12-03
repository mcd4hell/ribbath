// Ribbath matematik motoru: karmaşık denklemleri çözmek için hızlı, bağımlılıksız sayısal çekirdek.
// Tüm yoğun veriler Float64Array üzerinde (satır-öncelikli); Node ve tarayıcıda aynı çalışır.
//
//   import { matris, coz, kok, ode, ifade } from 'ribbath/mat';
//
// Türkçe adlar birincil, İngilizce karşılıklar alias olarak durur.

// ---------------------------------------------------------------- matris

/** n×m matris üretir. doldur(i, j) verilirse hücreleri onunla doldurur. */
export function matris(n, m = n, doldur) {
  if (!Number.isInteger(n) || !Number.isInteger(m) || n <= 0 || m <= 0) throw new Error('matris: boyutlar pozitif tam sayı olmalı');
  const d = new Float64Array(n * m);
  if (doldur) for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) d[i * m + j] = doldur(i, j);
  return { n, m, d };
}
/** English alias of `matris`. */
export const matrix = matris;

/** Dizi dizisinden matris yapar: matrisDan([[1,2],[3,4]]). */
export function matrisDan(dizi) {
  const n = dizi.length, m = dizi[0].length;
  const A = matris(n, m);
  for (let i = 0; i < n; i++) {
    const r = dizi[i];
    if (r.length !== m) throw new Error('matrisDan: satır uzunlukları eşit olmalı');
    for (let j = 0; j < m; j++) A.d[i * m + j] = r[j];
  }
  return A;
}
/** English alias of `matrisDan`. */
export const fromArrays = matrisDan;

/** Matrisi (veya Float64Array'i) düz diziye çevirir — gösterim/serileştirme için. */
export function diziler(A) {
  if (A instanceof Float64Array) return Array.from(A);
  const out = [];
  for (let i = 0; i < A.n; i++) out.push(Array.from(A.d.subarray(i * A.m, (i + 1) * A.m)));
  return out;
}
/** English alias of `diziler`. */
export const toArrays = diziler;

const boyutKontrol = (A, B, ad) => {
  if (A.n !== B.n || A.m !== B.m) throw new Error(ad + ': boyutlar uyuşmuyor');
};

/** Matris toplamı. */
export function topla(A, B) {
  boyutKontrol(A, B, 'topla');
  const C = matris(A.n, A.m), { d } = C;
  for (let k = 0; k < d.length; k++) d[k] = A.d[k] + B.d[k];
  return C;
}
/** English alias of `topla`. */
export const add = topla;

/** Matris farkı. */
export function cikar(A, B) {
  boyutKontrol(A, B, 'cikar');
  const C = matris(A.n, A.m), { d } = C;
  for (let k = 0; k < d.length; k++) d[k] = A.d[k] - B.d[k];
  return C;
}
/** English alias of `cikar`. */
export const sub = cikar;

/** Matrisi skalerle çarpar. */
export function skaler(A, k) {
  const C = matris(A.n, A.m), { d } = C;
  for (let i = 0; i < d.length; i++) d[i] = A.d[i] * k;
  return C;
}
/** English alias of `skaler`. */
export const scale = skaler;

/** Matris çarpımı (A.n×A.m · B.m×B.p). */
export function carp(A, B) {
  if (A.m !== B.n) throw new Error('carp: iç boyutlar uyuşmuyor');
  const n = A.n, m = A.m, p = B.m;
  const C = matris(n, p), c = C.d, a = A.d, b = B.d;
  for (let i = 0; i < n; i++) {
    const ia = i * m, ic = i * p;
    for (let k = 0; k < m; k++) {
      const v = a[ia + k];
      if (v === 0) continue;
      const ib = k * p;
      for (let j = 0; j < p; j++) c[ic + j] += v * b[ib + j];
    }
  }
  return C;
}
/** English alias of `carp`. */
export const mul = carp;

/** Transpoze. */
export function transpoze(A) {
  const T = matris(A.m, A.n);
  for (let i = 0; i < A.n; i++) for (let j = 0; j < A.m; j++) T.d[j * A.n + i] = A.d[i * A.m + j];
  return T;
}
/** English alias of `transpoze`. */
export const transpose = transpoze;

/** İz (köşegen toplamı). */
export function iz(A) {
  if (A.n !== A.m) throw new Error('iz: kare matris gerekli');
  let s = 0;
  for (let i = 0; i < A.n; i++) s += A.d[i * A.n + i];
  return s;
}
/** English alias of `iz`. */
export const trace = iz;

// ---------------------------------------------------------------- doğrusal sistemler

/**
 * A·x = b'yi tek geçişte Gauss eliminasyonu (kısmi pivot seçme ile) çözer.
 * En hızlı yol: L saklanmaz, A ve b kopyalanır, sonuç yeni Float64Array'dir.
 */
export function coz(A, b) {
  if (A.n !== A.m) throw new Error('coz: kare matris gerekli');
  const n = A.n;
  if (b.length !== n) throw new Error('coz: b uzunluğu eşit olmalı');
  const lu = new Float64Array(A.d); // A'nın kopyası
  const x = new Float64Array(b);
  for (let k = 0; k < n; k++) {
    // kısmi pivot: en büyük |lu[i][k]|
    let p = k, max = Math.abs(lu[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(lu[i * n + k]);
      if (v > max) { max = v; p = i; }
    }
    if (max === 0) throw new Error('coz: matris tekil (tamamlanamadı)');
    if (p !== k) {
      const pa = p * n, ka = k * n;
      for (let j = 0; j < n; j++) { const t = lu[pa + j]; lu[pa + j] = lu[ka + j]; lu[ka + j] = t; }
      const t = x[p]; x[p] = x[k]; x[k] = t;
    }
    const piv = lu[k * n + k], ka = k * n;
    for (let i = k + 1; i < n; i++) {
      const ia = i * n;
      const f = lu[ia + k] / piv;
      if (f === 0) continue;
      lu[ia + k] = 0;
      for (let j = k + 1; j < n; j++) lu[ia + j] -= f * lu[ka + j];
      x[i] -= f * x[k];
    }
  }
  // geriye yerine koyma
  for (let i = n - 1; i >= 0; i--) {
    const ia = i * n;
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= lu[ia + j] * x[j];
    x[i] = s / lu[ia + i];
  }
  return x;
}
/** English alias of `coz`. */
export const solve = coz;

/**
 * LU ayrışması (Doolittle + kısmi pivot). Sonuç:
 *   { n, d, piv, isaret }  — d: köşegen üstü U, altı L'nin çarpanları; piv: satır sırası.
 * Aynı matrisle çok sağ taraf çözülecekse coz yerine lu + luCoz kullan.
 */
export function lu(A) {
  if (A.n !== A.m) throw new Error('lu: kare matris gerekli');
  const n = A.n;
  const d = new Float64Array(A.d);
  const piv = new Int32Array(n);
  let isaret = 1;
  for (let k = 0; k < n; k++) {
    let p = k, max = Math.abs(d[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(d[i * n + k]);
      if (v > max) { max = v; p = i; }
    }
    if (max === 0) throw new Error('lu: matris tekil');
    piv[k] = p;
    if (p !== k) {
      const pa = p * n, ka = k * n;
      for (let j = 0; j < n; j++) { const t = d[pa + j]; d[pa + j] = d[ka + j]; d[ka + j] = t; }
      isaret = -isaret;
    }
    const piv_ = d[k * n + k], ka = k * n;
    for (let i = k + 1; i < n; i++) {
      const ia = i * n;
      const f = d[ia + k] / piv_;
      d[ia + k] = f;
      if (f === 0) continue;
      for (let j = k + 1; j < n; j++) d[ia + j] -= f * d[ka + j];
    }
  }
  return { n, d, piv, isaret };
}

/** lu() sonucuyla A·x = b'yi çözer (ileri + geri yerine koyma). */
export function luCoz({ n, d, piv }, b) {
  // lu() sırasında uygulanan satır takaslarının aynısını b'ye uygula
  const x = new Float64Array(b);
  for (let k = 0; k < n; k++) { const p = piv[k]; if (p !== k) { const t = x[k]; x[k] = x[p]; x[p] = t; } }
  for (let i = 1; i < n; i++) {
    const ia = i * n;
    let s = x[i];
    for (let j = 0; j < i; j++) s -= d[ia + j] * x[j];
    x[i] = s;
  }
  for (let i = n - 1; i >= 0; i--) {
    const ia = i * n;
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= d[ia + j] * x[j];
    x[i] = s / d[ia + i];
  }
  return x;
}
/** English alias of `luCoz`. */
export const luSolve = luCoz;

/** Determinant (LU üzerinden). */
export function determinant(A) {
  const { n, d, isaret } = lu(A);
  let det = isaret;
  for (let i = 0; i < n; i++) det *= d[i * n + i];
  return det;
}
/** English alias of `determinant`. */
export const det = determinant;

/** Matrisin tersi (LU + birim vektörler). */
export function ters(A) {
  const n = A.n;
  const f = lu(A);
  const e = new Float64Array(n);
  const satirlar = [];
  for (let j = 0; j < n; j++) {
    e.fill(0); e[j] = 1;
    satirlar.push(luCoz(f, e));
  }
  // satır vektörleri sütun olur: T[i][j] = X[j][i]  (X[j] = A⁻¹'in j. sütunu)
  const T = matris(n, n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) T.d[i * n + j] = satirlar[j][i];
  return T;
}
/** English alias of `ters`. */
export const inv = ters;

// ---------------------------------------------------------------- vektör

/** Nokta çarpım (Float64Array / dizi). */
export function nokta(a, b) {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}
/** English alias of `nokta`. */
export const dot = nokta;

/** Öklid normu. */
export function norm(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s);
}

/** Kalıntı ‖A·x − b‖ / ‖b‖ — çözüm doğruluğunu ölçer. */
export function kalinti(A, x, b) {
  const n = A.n;
  let ust = 0, alt = 0;
  for (let i = 0; i < n; i++) {
    const ia = i * A.m;
    let s = -b[i];
    for (let j = 0; j < n; j++) s += A.d[ia + j] * x[j];
    ust += s * s;
    alt += b[i] * b[i];
  }
  return Math.sqrt(ust) / (Math.sqrt(alt) || 1);
}
/** English alias of `kalinti`. */
export const residual = kalinti;

// ---------------------------------------------------------------- doğrusal olmayan denklemler

/**
 * Newton yöntemiyle f(x) = 0 kökünü bulur.
 * Türev verilmezse merkezi farkla sayısal hesaplanır.
 *   kok((x) => x * x - 2, 1)  →  { kok: 1.4142135623730951, adim: 5, sonF: 0 }
 */
export function kok(f, x0 = 0, { eps = 1e-12, enFazla = 100, turev = null } = {}) {
  let x = x0, adim = 0;
  for (; adim < enFazla; adim++) {
    const fx = f(x);
    if (!Number.isFinite(fx)) throw new Error('kok: f sonlu değil (x=' + x + ')');
    if (Math.abs(fx) < eps) return { kok: x, adim, sonF: fx };
    const df = turev ? turev(x) : ((f(x + 1e-7 * Math.max(1, Math.abs(x))) - f(x - 1e-7 * Math.max(1, Math.abs(x)))) / (2e-7 * Math.max(1, Math.abs(x))));
    if (!Number.isFinite(df) || df === 0) throw new Error('kok: türev sıfır ya da sonlu değil (x=' + x + ')');
    const dx = fx / df;
    x -= dx;
    if (Math.abs(dx) < eps) return { kok: x, adim: adim + 1, sonF: f(x) };
  }
  throw new Error('kok: ' + enFazla + ' adımda yakınsamadı (son x=' + x + ')');
}
/** English alias of `kok`. */
export const root = kok;

// ---------------------------------------------------------------- diferansiyel denklemler

/**
 * Klasik 4. mertebe Runge-Kutta (RK4) ile başlangıç değer problemi çözer.
 *   ode((t, y) => y, 0, 1, 1, 100)   →  y(1) ≈ e
 * f(t, y) → y' döner; y skalar ya da dizi olabilir (sistem).
 * Sonuç: { t: Float64Array, y: skalarsa Float64Array, değilse bileşen başına Float64Array }.
 */
export function ode(f, t0, t1, y0, adim = 100) {
  if (adim <= 0) throw new Error('ode: adim pozitif olmalı');
  const sistem = Array.isArray(y0);
  const n = sistem ? y0.length : 1;
  const y = Array.from({ length: n }, (_, i) => (sistem ? y0[i] : y0));
  const cekirdek = (t, v) => {
    const r = f(t, sistem ? v : v[0]);
    return Array.isArray(r) ? r : [r];
  };
  const t = new Float64Array(adim + 1);
  const out = Array.from({ length: n }, () => new Float64Array(adim + 1));
  for (let i = 0; i < n; i++) out[i][0] = y[i];
  const h = (t1 - t0) / adim;
  const k1 = new Array(n), k2 = new Array(n), k3 = new Array(n), k4 = new Array(n), w = new Array(n);
  for (let s = 0; s < adim; s++) {
    const tt = t0 + s * h;
    t[s] = tt;
    const r1 = cekirdek(tt, y); for (let i = 0; i < n; i++) k1[i] = r1[i] ?? 0;
    for (let i = 0; i < n; i++) w[i] = y[i] + (h / 2) * k1[i];
    const r2 = cekirdek(tt + h / 2, w); for (let i = 0; i < n; i++) k2[i] = r2[i] ?? 0;
    for (let i = 0; i < n; i++) w[i] = y[i] + (h / 2) * k2[i];
    const r3 = cekirdek(tt + h / 2, w); for (let i = 0; i < n; i++) k3[i] = r3[i] ?? 0;
    for (let i = 0; i < n; i++) w[i] = y[i] + h * k3[i];
    const r4 = cekirdek(tt + h, w); for (let i = 0; i < n; i++) k4[i] = r4[i] ?? 0;
    for (let i = 0; i < n; i++) y[i] += (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    for (let i = 0; i < n; i++) out[i][s + 1] = y[i];
  }
  t[adim] = t1;
  return { t, y: sistem ? out : out[0] };
}
/** English alias of `ode`. */
export const odeSolve = ode;

// ---------------------------------------------------------------- ifade derleyici

// 'sin(x) + 0.5*x^2' gibi metni, sabitleri katlanmış saf JS gövdesine çevirip
// new Function ile derler. Ayrıştırıcı yalnızca beyin listesindeki simgeleri
// kabul eder; metin asla koda doğrudan giremez (enjeksiyon kapalı).

const FONKSIYONLAR = {
  sin: 'Math.sin', cos: 'Math.cos', tan: 'Math.tan',
  asin: 'Math.asin', acos: 'Math.acos', atan: 'Math.atan', atan2: 'Math.atan2',
  sinh: 'Math.sinh', cosh: 'Math.cosh', tanh: 'Math.tanh',
  exp: 'Math.exp', ln: 'Math.log', log: 'Math.log', log2: 'Math.log2', log10: 'Math.log10',
  sqrt: 'Math.sqrt', cbrt: 'Math.cbrt', abs: 'Math.abs', sign: 'Math.sign',
  floor: 'Math.floor', ceil: 'Math.ceil', round: 'Math.round', trunc: 'Math.trunc',
  min: 'Math.min', max: 'Math.max', pow: 'Math.pow',
};
const SABITLER = { pi: 'Math.PI', e: 'Math.E', tau: 'Math.PI*2', inf: 'Infinity' };
const DEGISKENLER = new Set(['x', 't', 'y', 'n']);

function ifadeTokenlara(metin) {
  const tl = [];
  let i = 0;
  const s = String(metin);
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(s.slice(i));
      if (!m) throw new Error('ifade: geçersiz sayı (konum ' + i + ')');
      tl.push({ t: 'sayi', v: m[0], i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(s.slice(i));
      tl.push({ t: 'ad', v: m[0], i });
      i += m[0].length;
      continue;
    }
    if ('+-*/^(),'.includes(c)) { tl.push({ t: c, v: c, i }); i++; continue; }
    throw new Error('ifade: beklenmeyen karakter "' + c + '" (konum ' + i + ')');
  }
  tl.push({ t: 'son', v: '', i: s.length });
  return tl;
}

/** İfadeyi ayrıştırıp saf JS ifadesi üretir (sabitler katlanmış). */
export function ifadeKod(metin) {
  const tl = ifadeTokenlara(metin);
  let p = 0;
  const bak = () => tl[p];
  const ye = (t) => {
    if (tl[p].t !== t) throw new Error('ifade: "' + t + '" bekleniyordu, "' + (tl[p].v || 'son') + '" geldi (konum ' + tl[p].i + ')');
    return tl[p++].v;
  };
  const sayisal = (s) => /^-?[0-9.]/.test(s) && !/[A-Za-z_(]/.test(s);
  const katla = (op, a, b) => {
    if (sayisal(a) && sayisal(b)) {
      const x = +a, y2 = +b;
      const r = op === '+' ? x + y2 : op === '-' ? x - y2 : op === '*' ? x * y2 : op === '/' ? x / y2 : Math.pow(x, y2);
      return Number.isFinite(r) ? String(r) : '(' + r + ')';
    }
    return '(' + a + (op === '^' ? '**' : op) + b + ')';
  };

  function ifade() {
    let a = terim();
    while (bak().t === '+' || bak().t === '-') { const op = ye(bak().t); a = katla(op, a, terim()); }
    return a;
  }
  function terim() {
    let a = tekli();
    for (;;) {
      const b = bak();
      if (b.t === '*' || b.t === '/') { const op = ye(b.t); a = katla(op, a, tekli()); }
      else if (b.t === 'sayi' || b.t === 'ad' || b.t === '(') a = katla('*', a, tekli()); // kapalı çarpım: 2x, 3(x+1)
      else return a;
    }
  }
  function tekli() {
    if (bak().t === '-') { ye('-'); return '(-' + tekli() + ')'; }
    if (bak().t === '+') { ye('+'); return '(+' + tekli() + ')'; }
    return kuvvet();
  }
  function kuvvet() {
    const a = atom();
    if (bak().t === '^') { ye('^'); return katla('^', a, tekli()); } // sağa bağlanır: 2^3^2 = 512
    return a;
  }
  function atom() {
    const b = bak();
    if (b.t === 'sayi') return ye('sayi');
    if (b.t === '(') { ye('('); const ic = ifade(); ye(')'); return '(' + ic + ')'; }
    if (b.t === 'ad') {
      const ad = ye('ad');
      const f = FONKSIYONLAR[ad];
      if (f) {
        ye('(');
        const args = [ifade()];
        while (bak().t === ',') { ye(','); args.push(ifade()); }
        ye(')');
        return f + '(' + args.join(',') + ')';
      }
      if (Object.hasOwn(SABITLER, ad)) return SABITLER[ad];
      if (DEGISKENLER.has(ad)) return ad;
      throw new Error('ifade: bilinmeyen ad "' + ad + '" (konum ' + b.i + ')');
    }
    throw new Error('ifade: beklenmeyen "' + (b.v || 'son') + '" (konum ' + b.i + ')');
  }

  const kod = ifade();
  if (bak().t !== 'son') throw new Error('ifade: fazla girdi "' + bak().v + '" (konum ' + bak().i + ')');
  return kod;
}

/**
 * Mat ifadesini derleyip fn(x, t, y, n) işlevi döndürür.
 *   const f = ifade('sin(x) * exp(-x/8) + x/4');
 *   f(2);  // 0.5065...
 * Kapalı çarpım (2x), ^ kuvvet, sabit katlama desteklenir.
 */
export function ifade(metin) {
  const kod = ifadeKod(metin);
  const fn = new Function('x', 't', 'y', 'n', '"use strict"; return (' + kod + ');');
  fn.kod = kod;
  fn.kaynak = String(metin);
  return fn;
}
/** English alias of `ifade`. */
export const expression = ifade;

/** fn'i [a, b] üzerinde n noktaya değerlendirip Float64Array döndürür. */
export function degerler(fn, n, a = 0, b = 1) {
  const out = new Float64Array(n);
  const adim = (b - a) / (n - 1 || 1);
  for (let i = 0; i < n; i++) out[i] = fn(a + i * adim);
  return out;
}
/** English alias of `degerler`. */
export const sample = degerler;

// ---------------------------------------------------------------- ölçüm

/**
 * fn'i tekrar kez koşup en iyi (minimum) süreyi milisaniye olarak döndürür.
 * Bir kez ısıtma koşusu yapar; JIT'in ilk derlemesi ölçüme karışmaz.
 */
export function olc(fn, tekrar = 1) {
  fn(); // ısıtma
  let enIyi = Infinity, sonuc;
  const simdi = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  for (let k = 0; k < tekrar; k++) {
    const t0 = simdi();
    sonuc = fn();
    const dt = simdi() - t0;
    if (dt < enIyi) enIyi = dt;
  }
  return { ms: enIyi, sonuc };
}
/** English alias of `olc`. */
export const bench = olc;

// ---------------------------------------------------------------- istatistik

/** Toplam. */
export function toplam(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
}
/** English alias of `toplam`. */
export const sum = toplam;

/** Aritmetik ortalama. */
export function ortalama(a) {
  return a.length ? toplam(a) / a.length : 0;
}
/** English alias of `ortalama`. */
export const mean = ortalama;

/** Standart sapma (örneklem, n−1). */
export function std(a) {
  const n = a.length;
  if (n < 2) return 0;
  const m = ortalama(a);
  let s = 0;
  for (let i = 0; i < n; i++) { const d = a[i] - m; s += d * d; }
  return Math.sqrt(s / (n - 1));
}
