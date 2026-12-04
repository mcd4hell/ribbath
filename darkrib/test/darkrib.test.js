// darkrib testleri: node darkrib/test/darkrib.test.js
import { olustur, tara, tani, renk, kucult } from '../src/index.js';

let gecti = 0, kaldi = 0;
const test = (ad, fn) => {
  try { fn(); gecti++; console.log('  \x1b[32m✓\x1b[0m', ad); }
  catch (e) { kaldi++; console.log('  \x1b[31m✗\x1b[0m', ad, '\n     ', e.message); }
};
const icerir = (css, parca) => { if (!css.includes(parca)) throw new Error(`"${parca}" bulunamadı\n${css.slice(0, 600)}`); };
const css = (s) => olustur(s, { preflight: false, bilesenler: false }).split('\n').slice(1).join('\n');

console.log('darkrib');
test('düzen ve boşluk', () => {
  const c = css('flex items-center gap-4 p-4 px-6 -mt-2 w-1/2 space-y-2');
  icerir(c, '.flex{display:flex}');
  icerir(c, '.items-center{align-items:center}');
  icerir(c, '.gap-4{gap:1rem}');
  icerir(c, '.px-6{padding-left:1.5rem;padding-right:1.5rem}');
  icerir(c, '.-mt-2{margin-top:calc(0.5rem * -1)}');
  icerir(c, '.w-1\\/2{width:50%}');
  icerir(c, '.space-y-2 > :not(:first-child){margin-top:0.5rem}');
  if (c.indexOf('.p-4{') > c.indexOf('.px-6{')) throw new Error('p-4, px-6 tarafından ezilebilmeli (önce gelmeli)');
});
test('iOS renkleri, tonlar ve saydamlık', () => {
  const c = css('bg-surface-2 text-label-2 bg-blue/50 bg-blue-300 text-red border-separator bg-sky');
  icerir(c, '.bg-surface-2{background-color:var(--dr-surface-2)}');
  icerir(c, '.text-label-2{color:var(--dr-label-2)}');
  icerir(c, '.bg-blue\\/50{background-color:color-mix(in srgb,var(--dr-blue) 50%,transparent)}');
  icerir(c, 'color-mix(in oklab,var(--dr-blue),white 40%)');
  icerir(c, '.bg-sky{background-color:var(--dr-cyan)}');
  if (renk('gray-800') !== 'var(--dr-gray-800)') throw new Error('gri ölçeği');
});
test('varyantlar: hover, kesme noktası, group, önemli', () => {
  const c = css('hover:bg-blue md:grid-cols-3 sm:hover:opacity-50 group-hover:text-blue !text-red active:scale-95');
  icerir(c, '@media (hover:hover){.hover\\:bg-blue:hover{background-color:var(--dr-blue)}}');
  icerir(c, '@media (min-width:768px){.md\\:grid-cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}}');
  icerir(c, '@media (min-width:640px){@media (hover:hover){.sm\\:hover\\:opacity-50:hover{opacity:0.5}}}');
  icerir(c, '.group:hover .group-hover\\:text-blue{color:var(--dr-blue)}');
  icerir(c, '.\\!text-red{color:var(--dr-red)!important}');
  icerir(c, '.active\\:scale-95:active{scale:0.95}');
  if (c.indexOf('md\\:grid') < c.indexOf('.hover\\:bg-blue')) throw new Error('kesme noktaları sonda olmalı');
});
test('keyfi değerler', () => {
  const c = css('w-[calc(100%-2rem)] bg-[#123456] text-[22px] [mask-type:luminance] grid-cols-[1fr_auto]');
  icerir(c, 'width:calc(100%-2rem)');
  icerir(c, 'background-color:#123456');
  icerir(c, 'font-size:22px');
  icerir(c, 'mask-type:luminance');
  icerir(c, 'grid-template-columns:1fr auto');
});
test('iOS eklemeleri: yazı stilleri, güvenli alan, malzeme, köşe', () => {
  const c = css('text-headline text-large-title p-safe pb-safe material-chrome rounded-ios tint-orange');
  icerir(c, 'font-size:1.0625rem;line-height:1.375rem;letter-spacing:calc(-0.024em * var(--dr-ls));font-weight:600');
  icerir(c, 'padding-bottom:env(safe-area-inset-bottom)');
  icerir(c, 'backdrop-filter:blur(20px) saturate(180%)');
  icerir(c, '@supports (corner-shape: squircle)');
  icerir(c, '.tint-orange{--dr-tint:var(--dr-orange)}');
});
test('bilinmeyenler üretilmez', () => {
  if (tani(['foo-bar', 'p-4x', 'bg-zzz', 'xyz:flex', 'text-']).length) throw new Error('tanınmamalıydı');
});
test('tarayıcı: .rib, class: yönergesi, JS dizeleri', () => {
  const k = tara(`<div class="p-4 {aktif ? 'bg-blue' : 'bg-gray'}" class:ring-2={x}>`);
  for (const t of ['p-4', 'bg-blue', 'bg-gray', 'ring-2']) if (!k.has(t)) throw new Error(`${t} taranmadı: ${[...k]}`);
});
test('bileşenler yalnızca kullanılınca eklenir', () => {
  const a = olustur('ios-btn', { preflight: false });
  icerir(a, '.ios-btn{');
  if (a.includes('.ios-switch{')) throw new Error('kullanılmayan bileşen eklendi');
});
test('Liquid Glass ve yazı tipi', () => {
  const c = css('glass glass-thin glass-tinted font-sans');
  icerir(c, '.glass{background:var(--dr-glass-sheen),var(--dr-glass-fill);-webkit-backdrop-filter:var(--dr-glass-blur)');
  icerir(c, '.glass-tinted{background:var(--dr-glass-sheen),color-mix(in srgb,var(--dr-tint) 34%,transparent)');
  icerir(c, '.font-sans{font-family:var(--dr-font-sans)}');
  const f = olustur('p-4', { preflight: false, font: { ad: 'Poppins', yol: '/fonts/poppins', agirliklar: [400, 600] } });
  icerir(f, '@font-face{font-family:"Poppins";font-style:normal;font-weight:600;font-display:swap;src:url(/fonts/poppins-600-latin-ext.woff2)');
  icerir(f, '--dr-font-sans:"Poppins",');
  icerir(f, '--dr-ls:0.35');
  if ((f.match(/@font-face/g) || []).length !== 4) throw new Error('4 @font-face bekleniyordu');
  const variable = olustur('p-4', { preflight: false, font: { ad: 'Montserrat', yol: '/fonts/montserrat', agirlikAraligi: '400 700' } });
  icerir(variable, 'font-weight:400 700;font-display:swap;src:url(/fonts/montserrat.woff2)');
  if ((variable.match(/@font-face/g) || []).length !== 1) throw new Error('değişken font için tek @font-face bekleniyordu');
  if (olustur('p-4', { preflight: false }).includes('@font-face')) throw new Error('font yokken @font-face üretildi');
});
test('küçültme', () => {
  const k = kucult(olustur('flex ios-list ios-cell'));
  if (k.includes('\n')) throw new Error('satır sonu kaldı');
});

console.log(`\n${gecti} geçti, ${kaldi} kaldı`);
process.exit(kaldi ? 1 : 0);
