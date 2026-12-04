// darkrib temel stilleri (preflight) ve iOS bileşen katmanı — Liquid Glass.
// Apple'ın kuralı: cam, içeriğin ÜSTÜNDE yüzen gezinme ve kontrol katmanı içindir
// (sekme çubuğu, gezinme çubuğu, düğmeler, anahtarlar, sayfa, uyarı). İçerik katmanı
// (listeler, hücreler) düz ve okunaklı kalır.
// Bileşenler yalnızca sınıfları içerikte geçiyorsa CSS'e eklenir.
import { sistemRenkleri, anlamsal, gri, fontlar, UNICODE } from './tema.js';

const svg = (s) => `url("data:image/svg+xml,${encodeURIComponent(s)}")`;
const CHEVRON = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 14"><path d="M1.5 1.5 6.5 7l-5 5.5" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
const BACK = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 21"><path d="M10.5 1.5 2 10.5l8.5 9" fill="none" stroke="#000" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>');
const SEARCH = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="6.8" cy="6.8" r="5.3" fill="none" stroke="#98989F" stroke-width="1.8"/><path d="m10.8 10.8 4 4" stroke="#98989F" stroke-width="1.8" stroke-linecap="round"/></svg>');
const CHECK = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 14 12"><path d="M1.5 6.5 5 10l7.5-8.5" fill="none" stroke="#000" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>');

/** Cam tarifi: dolgu + parlama + kenar ışığı + derinlik. Değişkenlerle temalanır. */
export const CAM = {
  // yüzey: hafif aydınlık yarı saydam dolgu — arkasındaki renk görünür kalır
  fill: 'rgba(52,52,58,.42)',
  // üstten süzülen ışık (speküler parlama) ve alttaki ince yansıma
  sheen: 'linear-gradient(180deg,rgba(255,255,255,.16) 0%,rgba(255,255,255,.05) 34%,rgba(255,255,255,0) 58%,rgba(255,255,255,.06) 100%)',
  // arkadaki içeriği bulanıklaştır, rengini doygunlaştır, biraz aydınlat
  blur: 'blur(28px) saturate(200%) brightness(1.14)',
  // kenar ışığı (üstte parlak, altta sönük) + yüzme gölgesi
  edge: 'inset 0 1px 0 rgba(255,255,255,.34),inset 0 -1px 0 rgba(255,255,255,.08),inset 0 0 0 .5px rgba(255,255,255,.16),0 18px 48px -14px rgba(0,0,0,.75),0 3px 10px rgba(0,0,0,.3)',
};

export function degiskenler(tint, font) {
  const v = [];
  for (const [k, c] of Object.entries(sistemRenkleri)) v.push(`--dr-${k}:${c}`);
  for (const [k, c] of Object.entries(gri)) v.push(`--dr-gray-${k}:${c}`);
  v.push(`--dr-gray:${gri[500]}`);
  v.push(`--dr-tint-base:${tint}`);
  for (const [k, c] of Object.entries(anlamsal)) v.push(`--dr-${k}:${c}`);
  v.push('--dr-ease:cubic-bezier(0.32,0.72,0,1)');
  v.push('--dr-ring-color:color-mix(in srgb,var(--dr-tint) 55%,transparent)');
  v.push(`--dr-glass-fill:${CAM.fill}`, `--dr-glass-sheen:${CAM.sheen}`, `--dr-glass-blur:${CAM.blur}`, `--dr-glass-edge:${CAM.edge}`);
  const aile = font ? `"${font.ad}",` : '';
  v.push(`--dr-font-sans:${aile}${fontlar.sans}`, `--dr-font-display:${aile}${fontlar.display}`);
  // SF için ayarlanmış harf aralıkları geniş yazı tiplerinde azaltılır
  v.push(`--dr-ls:${font ? font.harfAraligi ?? 0.35 : 1}`);
  return `:root{${v.join(';')}}`;
}

/** Kendi sunucunda barındırılan yazı tipi için @font-face kuralları */
export function fontYuzleri(font) {
  if (!font || !font.yol) return '';
  if (font.agirlikAraligi) {
    return `@font-face{font-family:"${font.ad}";font-style:normal;font-weight:${font.agirlikAraligi};font-display:swap;src:url(${font.yol}.woff2) format("woff2")}`;
  }
  const out = [];
  for (const w of font.agirliklar || [400, 500, 600, 700]) {
    for (const alt of font.altkumeler || ['latin', 'latin-ext']) {
      out.push(`@font-face{font-family:"${font.ad}";font-style:normal;font-weight:${w};font-display:swap;src:url(${font.yol}-${w}-${alt}.woff2) format("woff2");unicode-range:${UNICODE[alt]}}`);
    }
  }
  return out.join('\n');
}

const ls = (em) => `calc(${em} * var(--dr-ls))`;
const glass = 'background:var(--dr-glass-sheen),var(--dr-glass-fill);-webkit-backdrop-filter:var(--dr-glass-blur);backdrop-filter:var(--dr-glass-blur);box-shadow:var(--dr-glass-edge)';

export const preflight = `
*,::before,::after{box-sizing:border-box;margin:0;padding:0;border:0 solid var(--dr-separator)}
html{color-scheme:dark;-webkit-text-size-adjust:100%;text-size-adjust:100%;-webkit-tap-highlight-color:transparent;tab-size:4;background:#000}
body{min-height:100dvh;background:transparent;color:var(--dr-label);font-family:var(--dr-font-sans);font-size:1.0625rem;line-height:1.4;letter-spacing:${ls('-0.024em')};-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility;caret-color:var(--dr-tint);accent-color:var(--dr-tint)}
h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit;text-wrap:balance}
p{text-wrap:pretty}
a{color:inherit;text-decoration:inherit}
b,strong{font-weight:600}
code,kbd,samp,pre{font-family:${fontlar.mono};font-size:0.9em;letter-spacing:0}
img,svg,video,canvas,audio,iframe,embed,object{display:block;vertical-align:middle}
img,video{max-width:100%;height:auto}
button,input,optgroup,select,textarea{font:inherit;letter-spacing:inherit;color:inherit;background:transparent}
button,[role=button]{cursor:pointer;touch-action:manipulation}
:disabled{cursor:default}
input::placeholder,textarea::placeholder{color:var(--dr-label-3);opacity:1}
ol,ul,menu{list-style:none}
table{border-collapse:collapse;text-indent:0}
[hidden]:where(:not([hidden=until-found])){display:none}
::selection{background:color-mix(in srgb,var(--dr-tint) 45%,transparent);color:#fff}
:focus-visible{outline:2px solid var(--dr-tint);outline-offset:2px}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-thumb{background:var(--dr-fill-3);border-radius:10px;border:3px solid #000}
::-webkit-scrollbar-track{background:transparent}
html{scrollbar-color:var(--dr-fill-3) transparent}
@media (prefers-reduced-transparency:reduce){:root{--dr-glass-fill:rgba(44,44,48,.97);--dr-glass-blur:none}}
`;

/** [tetikleyici sınıflar, CSS] */
export const bilesenler = [
  [['dr-aurora'], `
.dr-aurora{position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none;background:radial-gradient(70% 55% at 50% -8%,rgba(94,92,230,.52) 0%,transparent 62%),radial-gradient(60% 50% at 98% 14%,rgba(10,132,255,.36) 0%,transparent 60%),radial-gradient(70% 55% at 2% 94%,rgba(64,203,224,.24) 0%,transparent 62%),radial-gradient(55% 45% at 82% 76%,rgba(191,90,242,.22) 0%,transparent 65%),radial-gradient(60% 40% at 50% 118%,rgba(10,80,255,.22) 0%,transparent 70%),#05060a}
.dr-aurora>i{position:absolute;inset:0;background:linear-gradient(rgba(255,255,255,.075) 1px,transparent 1px) 0 0/64px 64px,linear-gradient(90deg,rgba(255,255,255,.075) 1px,transparent 1px) 0 0/64px 64px;-webkit-mask-image:radial-gradient(130% 90% at 50% 0%,#000 0%,rgba(0,0,0,.4) 42%,transparent 70%);mask-image:radial-gradient(130% 90% at 50% 0%,#000 0%,rgba(0,0,0,.4) 42%,transparent 70%)}
.dr-aurora::before,.dr-aurora::after{content:"";position:absolute;border-radius:50%;filter:blur(80px);opacity:.55;will-change:transform}
.dr-aurora::before{width:62vmax;height:62vmax;left:-20vmax;top:-28vmax;background:radial-gradient(circle,rgba(10,132,255,.6),transparent 62%);animation:dr-orb-a 24s ease-in-out infinite alternate}
.dr-aurora::after{width:56vmax;height:56vmax;right:-18vmax;top:-16vmax;background:radial-gradient(circle,rgba(94,92,230,.55),transparent 62%);animation:dr-orb-b 30s ease-in-out infinite alternate}
@keyframes dr-orb-a{to{transform:translate3d(14vmax,12vmax,0) scale(1.16)}}
@keyframes dr-orb-b{to{transform:translate3d(-12vmax,18vmax,0) scale(1.1)}}
@media (prefers-reduced-motion:reduce){.dr-aurora::before,.dr-aurora::after{animation:none}}
@media (prefers-reduced-transparency:reduce){.dr-aurora{display:none}}
`],
  [['liquid', 'liquid-tint'], `
.liquid{position:relative;isolation:isolate;background:linear-gradient(180deg,rgba(255,255,255,.12) 0%,rgba(255,255,255,.03) 38%,rgba(255,255,255,.015) 62%,rgba(255,255,255,.06) 100%),rgba(20,20,24,.24);box-shadow:inset 0 1px 0 rgba(255,255,255,.55),inset 0 -1px 0 rgba(255,255,255,.14),inset 0 0 0 .5px rgba(255,255,255,.28),0 30px 70px -28px rgba(0,0,0,.9),0 2px 10px rgba(0,0,0,.3)}
.liquid-tint{background:linear-gradient(180deg,rgba(255,255,255,.18) 0%,rgba(255,255,255,.03) 55%),color-mix(in srgb,var(--dr-tint) 32%,transparent)}
@supports not (backdrop-filter:url(#x)){.liquid{-webkit-backdrop-filter:blur(26px) saturate(180%) brightness(1.1);backdrop-filter:blur(26px) saturate(180%) brightness(1.1)}}
@media (prefers-reduced-transparency:reduce){.liquid{background:rgba(30,30,34,.96);-webkit-backdrop-filter:none;backdrop-filter:none}}
`],
  [['ios-nav', 'ios-nav-title', 'ios-nav-back', 'ios-nav-action', 'ios-nav-group', 'ios-large-title'], `
.ios-nav{position:sticky;top:0;z-index:40;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;min-height:60px;padding:calc(env(safe-area-inset-top) + 8px) max(16px,env(safe-area-inset-right)) 8px max(16px,env(safe-area-inset-left));background:linear-gradient(180deg,rgba(8,8,10,.86) 0%,rgba(8,8,10,.52) 58%,rgba(8,8,10,0) 100%);-webkit-backdrop-filter:blur(20px) saturate(180%);backdrop-filter:blur(20px) saturate(180%);-webkit-mask-image:linear-gradient(180deg,#000 52%,transparent);mask-image:linear-gradient(180deg,#000 52%,transparent)}
.ios-nav-title{grid-column:2;font-size:1.0625rem;font-weight:600;letter-spacing:${ls('-0.024em')};text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ios-nav-back{grid-column:1;justify-self:start;display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 16px 0 12px;border-radius:999px;color:var(--dr-label);font-size:1.0625rem;${glass}}
.ios-nav-back::before{content:"";width:11px;height:19px;background:currentColor;-webkit-mask:${BACK} center/contain no-repeat;mask:${BACK} center/contain no-repeat}
.ios-nav-action{grid-column:3;justify-self:end;display:inline-flex;align-items:center;gap:16px;min-height:44px}
.ios-nav-group{display:inline-flex;align-items:center;gap:2px;padding:4px;border-radius:999px;${glass}}
.ios-large-title{font-family:var(--dr-font-display);font-size:2.125rem;line-height:1.2;font-weight:700;letter-spacing:${ls('0.011em')};padding:4px max(16px,env(safe-area-inset-left)) 8px}
`],
  [['ios-tabbar', 'ios-tab'], `
.ios-tabbar{position:fixed;left:50%;bottom:max(12px,env(safe-area-inset-bottom));z-index:40;display:flex;gap:2px;width:min(calc(100% - 32px),420px);padding:5px;border-radius:999px;transform:translateX(-50%);${glass}}
.ios-tab{position:relative;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;min-height:54px;border-radius:999px;color:var(--dr-label);font-size:0.625rem;font-weight:500;letter-spacing:${ls('0.01em')};transition:background-color .35s var(--dr-ease),color .35s var(--dr-ease),transform .35s var(--dr-ease)}
.ios-tab svg{width:26px;height:26px}
.ios-tab:active{transform:scale(.94);transition-duration:.1s}
.ios-tab[aria-current],.ios-tab.aktif,.ios-tab.active{color:var(--dr-tint);background:rgba(255,255,255,.1);box-shadow:inset 0 1px 0 rgba(255,255,255,.12)}
@media (prefers-reduced-motion:reduce){.ios-tab{transition:none}.ios-tab:active{transform:none}}
`],
  [['ios-list', 'ios-list-plain', 'ios-list-header', 'ios-list-footer', 'ios-cell', 'ios-cell-icon', 'ios-cell-title', 'ios-cell-subtitle', 'ios-cell-detail', 'ios-chevron', 'ios-cell-check'], `
.ios-list-header{padding:0 max(36px,calc(env(safe-area-inset-left) + 36px)) 8px;font-size:0.9375rem;line-height:1.3;font-weight:600;letter-spacing:${ls('-0.015em')};color:var(--dr-label)}
.ios-list{margin:0 max(16px,env(safe-area-inset-left)) 32px;background:linear-gradient(180deg,rgba(255,255,255,.045),rgba(255,255,255,.015)),rgba(28,28,32,.62);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);border-radius:26px;overflow:hidden;box-shadow:inset 0 1px 0 rgba(255,255,255,.09),inset 0 0 0 .5px rgba(255,255,255,.07),0 18px 44px -22px rgba(0,0,0,.9)}
.ios-list-header+.ios-list{margin-top:0}
.ios-list:has(+.ios-list-footer){margin-bottom:0}
.ios-list-plain{background:transparent;border-radius:0;margin-inline:0}
.ios-list-footer{padding:8px max(36px,calc(env(safe-area-inset-left) + 36px)) 0;margin-bottom:32px;font-size:0.8125rem;line-height:1.4;letter-spacing:${ls('-0.006em')};color:var(--dr-label-2)}
.ios-cell{position:relative;display:flex;align-items:center;gap:14px;min-height:52px;padding:12px 20px;font-size:1.0625rem;line-height:1.35;color:var(--dr-label);text-align:left;width:100%}
.ios-cell+.ios-cell::before{content:"";position:absolute;top:0;right:20px;left:20px;border-top:0.5px solid var(--dr-separator)}
.ios-cell:has(.ios-cell-icon)+.ios-cell:has(.ios-cell-icon)::before{left:64px}
a.ios-cell,button.ios-cell,label.ios-cell{cursor:pointer;transition:background-color .25s var(--dr-ease)}
a.ios-cell:active,button.ios-cell:active,label.ios-cell:active{background:rgba(255,255,255,.07);transition:none}
.ios-cell-icon{flex:none;display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:var(--dr-gray);color:#fff;box-shadow:inset 0 1px 0 rgba(255,255,255,.3),inset 0 -1px 0 rgba(0,0,0,.12)}
.ios-cell-icon svg{width:18px;height:18px}
.ios-cell-title{flex:1;min-width:0}
.ios-cell-subtitle{display:block;font-size:0.9375rem;line-height:1.35;color:var(--dr-label-2)}
.ios-cell-detail{color:var(--dr-label-2);text-align:right;white-space:nowrap}
.ios-chevron{flex:none;width:8px;height:14px;background:var(--dr-label-3);-webkit-mask:${CHEVRON} center/contain no-repeat;mask:${CHEVRON} center/contain no-repeat}
.ios-cell-check{flex:none;width:14px;height:12px;background:var(--dr-tint);-webkit-mask:${CHECK} center/contain no-repeat;mask:${CHECK} center/contain no-repeat}
`],
  [['ios-btn', 'ios-btn-filled', 'ios-btn-glass', 'ios-btn-tinted', 'ios-btn-gray', 'ios-btn-plain', 'ios-btn-destructive', 'ios-btn-sm', 'ios-btn-lg', 'ios-btn-block', 'ios-btn-icon'], `
.ios-btn{--b:var(--dr-tint);position:relative;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:48px;padding:0 22px;border-radius:999px;background:linear-gradient(180deg,rgba(255,255,255,.22),rgba(255,255,255,0) 55%),var(--b);color:#fff;font-size:1.0625rem;font-weight:600;letter-spacing:${ls('-0.024em')};white-space:nowrap;user-select:none;-webkit-user-select:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -1px 0 rgba(0,0,0,.15),0 8px 20px -8px color-mix(in srgb,var(--b) 70%,transparent);transition:transform .35s var(--dr-ease),filter .35s var(--dr-ease),background-color .25s var(--dr-ease)}
.ios-btn:active{transform:scale(.96);filter:brightness(1.18);transition-duration:.12s}
.ios-btn:disabled,.ios-btn[aria-disabled=true]{background:var(--dr-fill-3);color:var(--dr-label-3);box-shadow:none;filter:none;transform:none}
.ios-btn-glass{color:var(--dr-label);${glass}}
.ios-btn-glass.ios-btn-tinted{color:var(--b)}
.ios-btn-tinted{background:linear-gradient(180deg,rgba(255,255,255,.1),rgba(255,255,255,0) 60%),color-mix(in srgb,var(--b) 24%,transparent);color:var(--b);box-shadow:inset 0 1px 0 rgba(255,255,255,.14),inset 0 0 0 .5px color-mix(in srgb,var(--b) 30%,transparent)}
.ios-btn-gray{background:linear-gradient(180deg,rgba(255,255,255,.11),rgba(255,255,255,.05));color:var(--dr-tint);box-shadow:inset 0 1px 0 rgba(255,255,255,.14),inset 0 0 0 .5px rgba(255,255,255,.06)}
.ios-btn-plain{background:transparent;color:var(--b);padding:0 10px;font-weight:500;box-shadow:none}
.ios-btn-destructive{--b:var(--dr-red)}
.ios-btn-sm{min-height:34px;padding:0 14px;font-size:0.9375rem}
.ios-btn-lg{min-height:56px}
.ios-btn-block{display:flex;width:100%}
.ios-btn-icon{width:48px;padding:0}
.ios-btn-icon.ios-btn-sm{width:34px}
@media (prefers-reduced-motion:reduce){.ios-btn{transition:none}.ios-btn:active{transform:none}}
`],
  [['ios-switch'], `
.ios-switch{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:64px;height:28px;border-radius:999px;background:var(--dr-fill);cursor:pointer;box-shadow:inset 0 1px 2px rgba(0,0,0,.25);transition:background-color .3s var(--dr-ease)}
.ios-switch::after{content:"";position:absolute;top:2px;left:2px;width:38px;height:24px;border-radius:999px;background:#fff;box-shadow:0 3px 8px rgba(0,0,0,.2),0 1px 1px rgba(0,0,0,.1);transition:transform .4s var(--dr-ease),background-color .25s var(--dr-ease),box-shadow .25s var(--dr-ease),scale .25s var(--dr-ease)}
.ios-switch:checked{background:var(--dr-green)}
.ios-switch:checked::after{transform:translateX(22px)}
/* basılıyken başparmak cam merceğe dönüşür */
.ios-switch:active::after{scale:1.22;background:rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),inset 0 0 0 .5px rgba(255,255,255,.5),0 6px 16px rgba(0,0,0,.35);-webkit-backdrop-filter:blur(2px) saturate(200%);backdrop-filter:blur(2px) saturate(200%)}
.ios-switch:disabled{opacity:.5}
@media (prefers-reduced-motion:reduce){.ios-switch,.ios-switch::after{transition:none}.ios-switch:active::after{scale:1}}
`],
  [['ios-segmented', 'ios-segment'], `
.ios-segmented{display:flex;padding:4px;border-radius:999px;gap:2px;${glass}}
.ios-segment{flex:1;position:relative;display:grid;place-items:center;min-height:36px;padding:0 12px;border-radius:999px;font-size:0.875rem;font-weight:500;color:var(--dr-label);cursor:pointer;transition:background-color .35s var(--dr-ease),box-shadow .35s var(--dr-ease),transform .35s var(--dr-ease)}
.ios-segment:active{transform:scale(.95)}
.ios-segment input{position:absolute;opacity:0;pointer-events:none}
.ios-segment[aria-pressed=true],.ios-segment[aria-selected=true],.ios-segment.aktif,.ios-segment.active,.ios-segment:has(input:checked){background:linear-gradient(180deg,rgba(255,255,255,.2),rgba(255,255,255,.06));font-weight:600;box-shadow:inset 0 1px 0 rgba(255,255,255,.3),inset 0 0 0 .5px rgba(255,255,255,.14),0 4px 12px rgba(0,0,0,.3)}
@media (prefers-reduced-motion:reduce){.ios-segment{transition:none}.ios-segment:active{transform:none}}
`],
  [['ios-search'], `
.ios-search{display:block;width:100%;height:44px;padding:0 16px 0 40px;border-radius:999px;background:var(--dr-glass-sheen),var(--dr-glass-fill);background-image:${SEARCH},var(--dr-glass-sheen);background-repeat:no-repeat;background-position:15px center,0 0;background-size:17px,100% 100%;-webkit-backdrop-filter:var(--dr-glass-blur);backdrop-filter:var(--dr-glass-blur);box-shadow:var(--dr-glass-edge);font-size:1.0625rem;color:var(--dr-label);outline:none}
.ios-search::-webkit-search-cancel-button{-webkit-appearance:none}
.ios-search:focus-visible{box-shadow:var(--dr-glass-edge),0 0 0 2px var(--dr-ring-color)}
`],
  [['ios-input', 'ios-textarea'], `
.ios-input,.ios-textarea{display:block;width:100%;min-height:48px;padding:12px 18px;border-radius:18px;background:rgba(255,255,255,.06);-webkit-backdrop-filter:blur(16px) saturate(160%);backdrop-filter:blur(16px) saturate(160%);box-shadow:inset 0 1px 0 rgba(255,255,255,.09),inset 0 0 0 .5px rgba(255,255,255,.07);color:var(--dr-label);font-size:1.0625rem;outline:none;transition:box-shadow .25s var(--dr-ease),background-color .25s var(--dr-ease)}
.ios-cell .ios-input{min-height:0;padding:0;background:transparent;border-radius:0}
.ios-textarea{resize:vertical;min-height:110px}
.ios-input:focus-visible,.ios-textarea:focus-visible{box-shadow:0 0 0 2px var(--dr-ring-color)}
.ios-cell .ios-input:focus-visible{box-shadow:none}
`],
  [['ios-card'], `
.ios-card{position:relative;background:linear-gradient(180deg,rgba(255,255,255,.075) 0%,rgba(255,255,255,.025) 42%,rgba(255,255,255,.012) 100%),rgba(26,26,30,.58);-webkit-backdrop-filter:blur(26px) saturate(185%);backdrop-filter:blur(26px) saturate(185%);border-radius:28px;padding:22px;overflow:hidden;box-shadow:inset 0 1px 0 rgba(255,255,255,.11),inset 0 0 0 .5px rgba(255,255,255,.08),0 24px 60px -30px rgba(0,0,0,.95)}
`],
  [['ios-badge'], `
.ios-badge{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--dr-red);color:#fff;font-size:0.8125rem;font-weight:600;font-variant-numeric:tabular-nums;line-height:1;letter-spacing:0;box-shadow:inset 0 1px 0 rgba(255,255,255,.3)}
`],
  [['ios-sheet', 'ios-grabber', 'ios-backdrop'], `
.ios-backdrop{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.4);animation:dr-fade-in .3s var(--dr-ease)}
.ios-sheet{position:fixed;left:8px;right:8px;bottom:max(8px,env(safe-area-inset-bottom));z-index:51;max-height:calc(100dvh - 56px - env(safe-area-inset-top));overflow:auto;padding:0 0 12px;border-radius:34px;background:var(--dr-glass-sheen),rgba(30,30,34,.68);-webkit-backdrop-filter:blur(34px) saturate(200%);backdrop-filter:blur(34px) saturate(200%);box-shadow:var(--dr-glass-edge);animation:dr-sheet-in .55s var(--dr-ease)}
.ios-sheet .ios-list{background:rgba(255,255,255,.06)}
.ios-sheet[data-rib-motion]{animation:none;background:var(--dr-glass-sheen),#181b24;-webkit-backdrop-filter:none;backdrop-filter:none}
.ios-backdrop[data-rib-motion]{animation:none}
.ios-grabber{width:36px;height:5px;margin:7px auto 10px;border-radius:3px;background:var(--dr-label-3)}
@keyframes dr-sheet-in{from{transform:translateY(105%)}}
@keyframes dr-fade-in{from{opacity:0}}
@media (prefers-reduced-motion:reduce){.ios-backdrop:not([data-rib-motion]),.ios-sheet:not([data-rib-motion]){animation:dr-fade-in .1s ease}}
`],
  [['ios-alert', 'ios-alert-title', 'ios-alert-message', 'ios-alert-actions'], `
.ios-alert{position:fixed;left:50%;top:50%;z-index:52;width:min(300px,calc(100% - 48px));padding:22px 16px 16px;transform:translate(-50%,-50%);border-radius:34px;text-align:center;background:var(--dr-glass-sheen),rgba(34,34,38,.72);-webkit-backdrop-filter:blur(30px) saturate(190%);backdrop-filter:blur(30px) saturate(190%);box-shadow:var(--dr-glass-edge);animation:dr-alert-in .45s var(--dr-ease)}
.ios-alert-title{padding:0 8px;font-size:1.0625rem;font-weight:600}
.ios-alert[data-rib-motion]{animation:none;background:var(--dr-glass-sheen),#181b24;-webkit-backdrop-filter:none;backdrop-filter:none}
.ios-alert-message{padding:4px 8px 18px;font-size:0.875rem;line-height:1.4;color:var(--dr-label-2)}
.ios-alert-actions{display:flex;gap:10px}
.ios-alert-actions>*{flex:1;min-height:46px;border-radius:999px;background:rgba(255,255,255,.1);box-shadow:inset 0 1px 0 rgba(255,255,255,.14);color:var(--dr-label);font-size:1.0625rem;font-weight:500;transition:transform .3s var(--dr-ease),background-color .2s var(--dr-ease)}
.ios-alert-actions>*:active{transform:scale(.96);background:rgba(255,255,255,.18)}
.ios-alert-actions>[data-varsayilan],.ios-alert-actions>[data-default]{background:linear-gradient(180deg,rgba(255,255,255,.22),rgba(255,255,255,0) 55%),var(--dr-tint);color:#fff;font-weight:600}
@keyframes dr-alert-in{from{opacity:0;transform:translate(-50%,-50%) scale(1.12)}}
@media (prefers-reduced-motion:reduce){.ios-alert:not([data-rib-motion]){animation:dr-fade-in .1s ease}.ios-alert-actions>*{transition:none}.ios-alert-actions>*:active{transform:none}}
`],
  [['ios-slider'], `
.ios-slider{appearance:none;-webkit-appearance:none;width:100%;height:32px;background:transparent;--v:50%}
.ios-slider::-webkit-slider-runnable-track{height:6px;border-radius:3px;background:linear-gradient(var(--dr-tint),var(--dr-tint)) 0/var(--v) 100% no-repeat,var(--dr-fill)}
.ios-slider::-webkit-slider-thumb{-webkit-appearance:none;width:38px;height:24px;margin-top:-9px;border-radius:999px;background:#fff;box-shadow:0 3px 8px rgba(0,0,0,.25);transition:scale .25s var(--dr-ease),background-color .25s var(--dr-ease),box-shadow .25s var(--dr-ease)}
.ios-slider:active::-webkit-slider-thumb{scale:1.25;background:rgba(255,255,255,.24);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),inset 0 0 0 .5px rgba(255,255,255,.5),0 6px 16px rgba(0,0,0,.35)}
.ios-slider::-moz-range-track{height:6px;border-radius:3px;background:var(--dr-fill)}
.ios-slider::-moz-range-progress{height:6px;border-radius:3px;background:var(--dr-tint)}
@media (prefers-reduced-motion:reduce){.ios-slider::-webkit-slider-thumb{transition:none}.ios-slider:active::-webkit-slider-thumb{scale:1}}
.ios-slider::-moz-range-thumb{width:38px;height:24px;border:0;border-radius:999px;background:#fff}
`],
  [['ios-progress'], `
.ios-progress{appearance:none;-webkit-appearance:none;width:100%;height:6px;border-radius:3px;overflow:hidden;background:var(--dr-fill)}
.ios-progress::-webkit-progress-bar{background:var(--dr-fill)}
.ios-progress::-webkit-progress-value{background:var(--dr-tint);border-radius:3px;transition:width .3s var(--dr-ease)}
.ios-progress::-moz-progress-bar{background:var(--dr-tint)}
@media (prefers-reduced-motion:reduce){.ios-progress::-webkit-progress-value{transition:none}}
`],
  [['ios-spinner'], `
.ios-spinner{width:20px;height:20px;border-radius:50%;background:conic-gradient(from 0deg,transparent 10%,var(--dr-gray));-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 2px));mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 2px));animation:dr-spin .9s steps(12) infinite}
@keyframes dr-spin{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.ios-spinner{animation:none}}
`],
];
