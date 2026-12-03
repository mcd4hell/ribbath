// Matematik motoru testleri: node test/mat.test.js
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  matris, matrisDan, diziler, topla, cikar, skaler, carp, transpoze, iz,
  coz, lu, luCoz, determinant, ters, nokta, norm, kalinti,
  kok, ode, ifade, ifadeKod, degerler, olc, toplam, ortalama, std,
} from '../src/runtime/mat.js';

let gecti = 0, kaldi = 0;
async function test(ad, fn) {
  try { await fn(); gecti++; console.log('  \x1b[32m✓\x1b[0m', ad); }
  catch (e) { kaldi++; console.log('  \x1b[31m✗\x1b[0m', ad, '\n    ', e.message); }
}
const ok = (c, m) => { if (!c) throw new Error(m || 'beklenen koşul sağlanmadı'); };
const yakın = (a, b, t = 1e-9, m) => ok(Math.abs(a - b) <= t, m || `${a} ≈ ${b} değil (tol=${t})`);

// Deterministik rastgele matris (diagonal baskın → her zaman tersinir)
function rasgele(n, tohum = 42) {
  let s = tohum;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const A = matris(n, n, (i, j) => (i === j ? n + rnd() : rnd()));
  const b = new Float64Array(n).map(() => rnd());
  return { A, b };
}

console.log('matematik motoru (ribbath/mat)');

await test('matris üretimi ve erişim', () => {
  const A = matris(2, 3, (i, j) => i * 3 + j);
  ok(A.n === 2 && A.m === 3 && A.d.length === 6);
  ok(A.d[4] === 4, 'd[4] = 4 olmalı');
  ok(diziler(A)[1][2] === 5, 'diziler doğru dönmeli');
});

await test('matrisDan gidiş-dönüş', () => {
  const A = matrisDan([[1, 2], [3, 4]]);
  ok(diziler(A)[0][1] === 2);
  let firladi = false;
  try { matrisDan([[1, 2], [3]]); } catch { firladi = true; }
  ok(firladi, 'eşit olmayan satır hata vermeli');
});

await test('topla / cikar / skaler / transpoze / iz', () => {
  const A = matrisDan([[1, 2], [3, 4]]);
  const B = matrisDan([[5, 6], [7, 8]]);
  yakın(diziler(topla(A, B))[0][0], 6);
  yakın(diziler(cikar(B, A))[1][1], 4);
  yakın(diziler(skaler(A, 2))[0][1], 4);
  yakın(diziler(transpoze(A))[0][1], 3);
  yakın(iz(A), 5);
});

await test('matris çarpımı (3×3 bilinen sonuç)', () => {
  const A = matrisDan([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  const B = matrisDan([[9, 8, 7], [6, 5, 4], [3, 2, 1]]);
  const C = diziler(carp(A, B));
  yakın(C[0][0], 30); yakın(C[0][2], 18);
  yakın(C[2][0], 138); yakın(C[2][2], 90);
});

await test('carp boyut hatası', () => {
  let firladi = false;
  try { carp(matris(2, 3), matris(2, 3)); } catch { firladi = true; }
  ok(firladi);
});

await test('coz: 3×3 sistem tam çözülür', () => {
  const A = matrisDan([[2, 1, -1], [-3, -1, 2], [-2, 1, 2]]);
  const b = [8, -11, -3];
  const x = coz(A, Float64Array.from(b));
  [2, 3, -1].forEach((v, i) => yakın(x[i], v, 1e-12, `x[${i}] = ${v} olmalı`));
});

await test('coz: 200×200 rastgele sistem kalıntısı < 1e-10', () => {
  const { A, b } = rasgele(200);
  const x = coz(A, b);
  ok(kalinti(A, x, b) < 1e-10, 'kalıntı çok büyük: ' + kalinti(A, x, b));
});

await test('coz: tekil matris hata verir', () => {
  const A = matrisDan([[1, 2], [2, 4]]);
  let firladi = false;
  try { coz(A, new Float64Array([1, 2])); } catch { firladi = true; }
  ok(firladi);
});

await test('lu + luCoz: coz ile aynı sonucu verir', () => {
  const { A, b } = rasgele(60, 7);
  const x1 = coz(A, b);
  const x2 = luCoz(lu(A), b);
  for (let i = 0; i < 60; i++) yakın(x1[i], x2[i], 1e-9);
});

await test('luCoz: aynı LU ile birden çok sağ taraf', () => {
  const { A } = rasgele(40, 11);
  const f = lu(A);
  const b1 = new Float64Array(40).fill(1);
  const b2 = new Float64Array(40).fill(2);
  const x1 = luCoz(f, b1), x2 = luCoz(f, b2);
  for (let i = 0; i < 40; i++) yakın(x2[i], 2 * x1[i], 1e-9);
});

await test('determinant: bilinen değerler', () => {
  yakın(determinant(matrisDan([[1, 2], [3, 4]])), -2, 1e-12);
  yakın(determinant(matrisDan([[6, 1, 1], [4, -2, 5], [2, 8, 7]])), -306, 1e-9);
});

await test('ters: A·A⁻¹ = I', () => {
  const { A } = rasgele(30, 5);
  const T = ters(A);
  const P = carp(A, T);
  for (let i = 0; i < 30; i++) for (let j = 0; j < 30; j++) yakın(P.d[i * 30 + j], i === j ? 1 : 0, 1e-9);
});

await test('nokta / norm', () => {
  yakın(nokta([1, 2, 3], [4, 5, 6]), 32);
  yakın(norm([3, 4]), 5);
});

await test('kok: x² − 2 → √2 (kuadratik yakınsama)', () => {
  const r = kok((x) => x * x - 2, 1);
  yakın(r.kok, Math.SQRT2, 1e-10);
  ok(r.adim <= 6, 'Newton 6 adımdan azda bulmalı, ' + r.adim + ' adım sürdü');
});

await test('kok: kübik denklem x³ − x − 2', () => {
  const r = kok((x) => x * x * x - x - 2, 1);
  yakın(r.kok, 1.5213797068045676, 1e-9);
});

await test('kok: türev verilirse onu kullanır', () => {
  const r = kok((x) => x * x - 2, 1, { turev: (x) => 2 * x });
  yakın(r.kok, Math.SQRT2, 1e-10);
});

await test('kok: yakınsamazsa hata verir', () => {
  let firladi = false;
  try { kok(Math.cos, 0, { enFazla: 5 }); } catch { firladi = true; }
  ok(firladi);
});

await test('ode: y′ = y, y(0)=1 → y(1) = e (RK4 hassasiyeti)', () => {
  const { y } = ode((t, v) => v, 0, 1, 1, 100);
  ok(y instanceof Float64Array, 'skalar girdi → Float64Array çıkış');
  yakın(y[100], Math.E, 1e-8, 'RK4 hatası 1e-8 altında olmalı');
});

await test('ode: sistem (sönümlü salınım) enerji azalır', () => {
  // y1' = y2, y2' = −y1 − 0.2·y2
  const { y } = ode((t, v) => [v[1], -v[0] - 0.2 * v[1]], 0, 20, [1, 0], 2000);
  ok(Array.isArray(y) && y.length === 2, 'dizi girdi → bileşen dizisi çıkış');
  const enerjiSon = 0.5 * (y[0][2000] ** 2 + y[1][2000] ** 2);
  ok(enerjiSon < 0.2, 'sönüm enerjiyi düşürmeli: ' + enerjiSon);
  yakın(y[0][0], 1);
});

await test('ifade: temel işlemler ve öncelik', () => {
  yakın(ifade('1 + 2 * 3')(0), 7);
  yakın(ifade('(1 + 2) * 3')(0), 9);
  yakın(ifade('2 ^ 3 ^ 2')(0), 512, 1e-12, 'kuvvet sağa bağlanmalı');
  yakın(ifade('-x ^ 2')(3), -9, 1e-12, '−x² = −(x²)');
});

await test('ifade: kapalı çarpım 2x, 3sin(x), (x+1)(x−1)', () => {
  yakın(ifade('2x')(5), 10);
  yakın(ifade('3sin(x)')(Math.PI / 2), 3, 1e-12);
  yakın(ifade('(x+1)(x-1)')(5), 24);
});

await test('ifade: sabit katlama koda gömülür', () => {
  ok(ifadeKod('1 + 2 * 3') === '7', 'katlandı: ' + ifadeKod('1 + 2 * 3'));
  ok(ifadeKod('sin(0) + 2^10') === '(Math.sin(0)+1024)', 'iç sabitler katlandı');
});

await test('ifade: fonksiyonlar ve sabitler', () => {
  yakın(ifade('sin(pi)')(0), 0, 1e-12);
  yakın(ifade('sqrt(x)')(16), 4);
  yakın(ifade('ln(e ^ x)')(3), 3, 1e-12);
  yakın(ifade('min(x, 3)')(10), 3);
  yakın(ifade('atan2(x, x)')(1), Math.PI / 4, 1e-12);
});

await test('ifade: değişkenler x t y n', () => {
  const f = ifade('x + 2t + 3y + 4n');
  yakın(f(1, 2, 3, 4), 1 + 4 + 9 + 16);
});

await test('ifade: geçersiz girdi hata verir (enjeksiyon kapalı)', () => {
  for (const kotu of ['', 'x +', 'sin x', 'foo(x)', 'x # y', 'import("fs")', 'x; process.exit(1)']) {
    let firladi = false;
    try { ifade(kotu); } catch { firladi = true; }
    ok(firladi, `"${kotu}" reddedilmeliydi`);
  }
});

await test('ifade: derlenen kod yalnızca güvenli semboller içerir', () => {
  const kod = ifadeKod('2x + sin(x) - exp(-x/8)');
  ok(!/[;{}]|process|import|require|=>|function/.test(kod), 'kod gövdesi tek ifade olmalı: ' + kod);
});

await test('degerler: [a,b] üzerinde n nokta', () => {
  const d = degerler(ifade('x^2'), 5, 0, 4);
  ok(d.length === 5);
  [0, 1, 4, 9, 16].forEach((v, i) => yakın(d[i], v));
});

await test('olc: süre ölçer ve sonucu döndürür', () => {
  const r = olc(() => 6 * 7, 3);
  ok(r.sonuc === 42);
  ok(typeof r.ms === 'number' && r.ms >= 0);
});

await test('toplam / ortalama / std', () => {
  yakın(toplam([1, 2, 3, 4]), 10);
  yakın(ortalama([2, 4, 6]), 4);
  yakın(std([2, 4, 4, 4, 5, 5, 7, 9]), 2.138089935299395, 1e-12);
});

// ---- performans (duman testi: makine hızına göre üst sınır)

await test('perf: 512×512 çözüm 400 ms altında', () => {
  const { A, b } = rasgele(512, 3);
  const { ms, sonuc } = olc(() => coz(A, b), 1);
  ok(kalinti(A, sonuc, b) < 1e-8, 'hızlı çözüm de doğru olmalı');
  ok(ms < 400, '512×512 çözüm ' + ms.toFixed(1) + ' ms sürdü (400 ms üstü)');
  console.log('      512×512 çözüm: ' + ms.toFixed(1) + ' ms');
});

await test('perf: derlenmiş ifade 2M nokta 250 ms altında', () => {
  const f = ifade('sin(x) * exp(-x/8) + x/4');
  const N = 2_000_000;
  const out = new Float64Array(N);
  const { ms } = olc(() => { for (let i = 0; i < N; i++) out[i] = f(i * 0.001); }, 1);
  ok(Number.isFinite(out[N - 1]));
  ok(ms < 250, '2M değerlendirme ' + ms.toFixed(1) + ' ms sürdü (250 ms üstü)');
  console.log('      2M ifade değerlendirme: ' + ms.toFixed(1) + ' ms (' + (N / ms / 1000).toFixed(0) + ' M/sn)');
});

await test('perf: matris çarpımı 300×300 300 ms altında', () => {
  const { A } = rasgele(300, 9);
  const { ms } = olc(() => carp(A, A), 1);
  ok(ms < 300, '300³ çarpım ' + ms.toFixed(1) + ' ms sürdü');
  console.log('      300×300·300×300 çarpım: ' + ms.toFixed(1) + ' ms');
});

console.log(`\n${gecti} geçti, ${kaldi} kaldı`);
process.exit(kaldi ? 1 : 0);
