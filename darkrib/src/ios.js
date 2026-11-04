// darkrib temel stilleri (preflight) ve iOS bileşen katmanı.
// Bileşenler yalnızca sınıfları içerikte geçiyorsa CSS'e eklenir.
import { sistemRenkleri, anlamsal, gri, fontlar } from './tema.js';

const svg = (s) => `url("data:image/svg+xml,${encodeURIComponent(s)}")`;
const CHEVRON = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 14"><path d="M1.5 1.5 6.5 7l-5 5.5" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
const BACK = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 21"><path d="M10.5 1.5 2 10.5l8.5 9" fill="none" stroke="#000" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>');
const SEARCH = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="6.8" cy="6.8" r="5.3" fill="none" stroke="#8E8E93" stroke-width="1.8"/><path d="m10.8 10.8 4 4" stroke="#8E8E93" stroke-width="1.8" stroke-linecap="round"/></svg>');
const CHECK = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 14 12"><path d="M1.5 6.5 5 10l7.5-8.5" fill="none" stroke="#000" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>');

export function degiskenler(tint) {
  const v = [];
  for (const [k, c] of Object.entries(sistemRenkleri)) v.push(`--dr-${k}:${c}`);
  for (const [k, c] of Object.entries(gri)) v.push(`--dr-gray-${k}:${c}`);
  v.push(`--dr-gray:${gri[500]}`);
  v.push(`--dr-tint-base:${tint}`);
  for (const [k, c] of Object.entries(anlamsal)) v.push(`--dr-${k}:${c}`);
  v.push('--dr-ease:cubic-bezier(0.32,0.72,0,1)');
  v.push('--dr-ring-color:color-mix(in srgb,var(--dr-tint) 55%,transparent)');
  return `:root{${v.join(';')}}`;
}

export const preflight = `
*,::before,::after{box-sizing:border-box;margin:0;padding:0;border:0 solid var(--dr-separator)}
html{color-scheme:dark;-webkit-text-size-adjust:100%;text-size-adjust:100%;-webkit-tap-highlight-color:transparent;tab-size:4;background:#000}
body{min-height:100dvh;background:var(--dr-surface);color:var(--dr-label);font-family:${fontlar.sans};font-size:1.0625rem;line-height:1.375rem;letter-spacing:-0.024em;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility;caret-color:var(--dr-tint);accent-color:var(--dr-tint)}
h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit;text-wrap:balance}
p{text-wrap:pretty}
a{color:inherit;text-decoration:inherit}
b,strong{font-weight:600}
code,kbd,samp,pre{font-family:${fontlar.mono};font-size:0.9em}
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
`;

/** [tetikleyici sınıflar, CSS] */
export const bilesenler = [
  [['ios-nav', 'ios-nav-title', 'ios-nav-back', 'ios-nav-action', 'ios-large-title'], `
.ios-nav{position:sticky;top:0;z-index:40;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;min-height:44px;padding:env(safe-area-inset-top) max(16px,env(safe-area-inset-right)) 0 max(16px,env(safe-area-inset-left));background:rgba(22,22,24,.72);-webkit-backdrop-filter:blur(20px) saturate(180%);backdrop-filter:blur(20px) saturate(180%);border-bottom:0.5px solid var(--dr-separator)}
.ios-nav-title{grid-column:2;font-size:1.0625rem;font-weight:600;letter-spacing:-0.024em;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ios-nav-back{grid-column:1;justify-self:start;display:inline-flex;align-items:center;gap:6px;min-height:44px;color:var(--dr-tint);font-size:1.0625rem}
.ios-nav-back::before{content:"";width:12px;height:21px;background:currentColor;-webkit-mask:${BACK} center/contain no-repeat;mask:${BACK} center/contain no-repeat}
.ios-nav-action{grid-column:3;justify-self:end;display:inline-flex;align-items:center;gap:16px;min-height:44px;color:var(--dr-tint)}
.ios-large-title{font-family:${fontlar.display};font-size:2.125rem;line-height:2.5625rem;font-weight:700;letter-spacing:0.011em;padding:4px max(16px,env(safe-area-inset-left)) 8px}
`],
  [['ios-tabbar', 'ios-tab'], `
.ios-tabbar{position:fixed;inset:auto 0 0 0;z-index:40;display:flex;justify-content:space-around;padding:6px max(8px,env(safe-area-inset-right)) max(4px,env(safe-area-inset-bottom)) max(8px,env(safe-area-inset-left));background:rgba(22,22,24,.78);-webkit-backdrop-filter:blur(20px) saturate(180%);backdrop-filter:blur(20px) saturate(180%);border-top:0.5px solid var(--dr-separator)}
.ios-tab{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;min-height:44px;padding-top:2px;color:var(--dr-gray);font-size:0.625rem;font-weight:500;letter-spacing:0.01em}
.ios-tab svg{width:26px;height:26px}
.ios-tab[aria-current],.ios-tab.aktif,.ios-tab.active{color:var(--dr-tint)}
`],
  [['ios-list', 'ios-list-plain', 'ios-list-header', 'ios-list-footer', 'ios-cell', 'ios-cell-icon', 'ios-cell-title', 'ios-cell-subtitle', 'ios-cell-detail', 'ios-chevron', 'ios-cell-check'], `
.ios-list-header{padding:0 max(32px,calc(env(safe-area-inset-left) + 32px)) 7px;font-size:0.8125rem;line-height:1.125rem;letter-spacing:-0.006em;text-transform:uppercase;color:var(--dr-label-2)}
.ios-list{margin:0 max(16px,env(safe-area-inset-left)) 35px;background:var(--dr-surface-2);border-radius:10px;overflow:hidden}
.ios-list-header+.ios-list{margin-top:0}
.ios-list:has(+.ios-list-footer){margin-bottom:0}
.ios-list-plain{background:transparent;border-radius:0;margin-inline:0}
.ios-list-footer{padding:7px max(32px,calc(env(safe-area-inset-left) + 32px)) 0;margin-bottom:35px;font-size:0.8125rem;line-height:1.125rem;color:var(--dr-label-2)}
.ios-cell{position:relative;display:flex;align-items:center;gap:14px;min-height:44px;padding:11px 16px;font-size:1.0625rem;line-height:1.375rem;color:var(--dr-label);text-align:left;width:100%}
.ios-cell+.ios-cell::before{content:"";position:absolute;top:0;right:0;left:16px;border-top:0.5px solid var(--dr-separator)}
.ios-cell:has(.ios-cell-icon)+.ios-cell:has(.ios-cell-icon)::before{left:59px}
a.ios-cell,button.ios-cell,label.ios-cell{cursor:pointer;transition:background-color .2s var(--dr-ease)}
a.ios-cell:active,button.ios-cell:active,label.ios-cell:active{background:var(--dr-surface-4);transition:none}
.ios-cell-icon{flex:none;display:grid;place-items:center;width:29px;height:29px;border-radius:7px;background:var(--dr-gray);color:#fff}
.ios-cell-icon svg{width:18px;height:18px}
.ios-cell-title{flex:1;min-width:0}
.ios-cell-subtitle{display:block;font-size:0.9375rem;line-height:1.25rem;color:var(--dr-label-2)}
.ios-cell-detail{color:var(--dr-label-2);text-align:right;white-space:nowrap}
.ios-chevron{flex:none;width:8px;height:14px;background:var(--dr-label-3);-webkit-mask:${CHEVRON} center/contain no-repeat;mask:${CHEVRON} center/contain no-repeat}
.ios-cell-check{flex:none;width:14px;height:12px;background:var(--dr-tint);-webkit-mask:${CHECK} center/contain no-repeat;mask:${CHECK} center/contain no-repeat}
`],
  [['ios-btn', 'ios-btn-filled', 'ios-btn-tinted', 'ios-btn-gray', 'ios-btn-plain', 'ios-btn-destructive', 'ios-btn-sm', 'ios-btn-lg', 'ios-btn-block'], `
.ios-btn{--b:var(--dr-tint);display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 20px;border-radius:12px;background:var(--b);color:#fff;font-size:1.0625rem;font-weight:600;letter-spacing:-0.024em;white-space:nowrap;user-select:none;-webkit-user-select:none;transition:opacity .2s var(--dr-ease),transform .2s var(--dr-ease),background-color .2s var(--dr-ease)}
.ios-btn:active{opacity:.7;transform:scale(.98);transition-duration:0s}
.ios-btn:disabled,.ios-btn[aria-disabled=true]{background:var(--dr-fill-3);color:var(--dr-label-3);opacity:1;transform:none}
.ios-btn-tinted{background:color-mix(in srgb,var(--b) 22%,transparent);color:var(--b)}
.ios-btn-gray{background:var(--dr-fill-3);color:var(--dr-tint)}
.ios-btn-plain{background:transparent;color:var(--b);padding:0 8px;font-weight:400}
.ios-btn-destructive{--b:var(--dr-red)}
.ios-btn-destructive.ios-btn-plain,.ios-btn-destructive.ios-btn-tinted{color:var(--dr-red)}
.ios-btn-sm{min-height:30px;padding:0 12px;border-radius:15px;font-size:0.9375rem}
.ios-btn-lg{min-height:50px;border-radius:14px}
.ios-btn-block{display:flex;width:100%}
`],
  [['ios-switch'], `
.ios-switch{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:51px;height:31px;border-radius:31px;background:var(--dr-fill);cursor:pointer;transition:background-color .25s var(--dr-ease)}
.ios-switch::after{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 3px 8px rgba(0,0,0,.15),0 3px 1px rgba(0,0,0,.06);transition:transform .3s var(--dr-ease),width .2s var(--dr-ease)}
.ios-switch:active::after{width:31px}
.ios-switch:checked{background:var(--dr-green)}
.ios-switch:checked::after{transform:translateX(20px)}
.ios-switch:checked:active::after{transform:translateX(16px)}
.ios-switch:disabled{opacity:.5}
`],
  [['ios-segmented', 'ios-segment'], `
.ios-segmented{display:flex;padding:2px;border-radius:9px;background:var(--dr-fill-3);gap:2px}
.ios-segment{flex:1;position:relative;display:grid;place-items:center;min-height:28px;padding:0 10px;border-radius:7px;font-size:0.8125rem;font-weight:500;color:var(--dr-label);cursor:pointer;transition:background-color .2s var(--dr-ease)}
.ios-segment input{position:absolute;opacity:0;pointer-events:none}
.ios-segment[aria-pressed=true],.ios-segment[aria-selected=true],.ios-segment.aktif,.ios-segment.active,.ios-segment:has(input:checked){background:var(--dr-gray-600);font-weight:600;box-shadow:0 3px 8px rgba(0,0,0,.12),0 3px 1px rgba(0,0,0,.04)}
`],
  [['ios-search'], `
.ios-search{display:block;width:100%;height:36px;padding:0 10px 0 32px;border-radius:10px;background:var(--dr-fill-3) ${SEARCH} 9px center/16px no-repeat;font-size:1.0625rem;color:var(--dr-label);outline:none}
.ios-search::-webkit-search-cancel-button{-webkit-appearance:none}
.ios-search:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dr-ring-color)}
`],
  [['ios-input', 'ios-textarea'], `
.ios-input,.ios-textarea{display:block;width:100%;min-height:44px;padding:11px 16px;border-radius:10px;background:var(--dr-surface-2);color:var(--dr-label);font-size:1.0625rem;outline:none;transition:box-shadow .2s var(--dr-ease)}
.ios-cell .ios-input{min-height:0;padding:0;background:transparent;border-radius:0}
.ios-textarea{resize:vertical;min-height:100px}
.ios-input:focus-visible,.ios-textarea:focus-visible{box-shadow:0 0 0 2px var(--dr-ring-color)}
.ios-cell .ios-input:focus-visible{box-shadow:none}
`],
  [['ios-card'], `
.ios-card{background:var(--dr-surface-2);border-radius:16px;padding:16px;overflow:hidden}
`],
  [['ios-badge'], `
.ios-badge{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--dr-red);color:#fff;font-size:0.8125rem;font-weight:500;font-variant-numeric:tabular-nums;line-height:1}
`],
  [['ios-sheet', 'ios-grabber', 'ios-backdrop'], `
.ios-backdrop{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.48)}
.ios-sheet{position:fixed;inset:auto 0 0 0;z-index:51;max-height:calc(100dvh - 40px - env(safe-area-inset-top));overflow:auto;padding:0 0 max(16px,env(safe-area-inset-bottom));border-radius:10px 10px 0 0;background:var(--dr-surface-2);animation:dr-sheet-in .45s var(--dr-ease)}
.ios-grabber{width:36px;height:5px;margin:5px auto 10px;border-radius:3px;background:var(--dr-label-3)}
@keyframes dr-sheet-in{from{transform:translateY(100%)}}
@media (prefers-reduced-motion:reduce){.ios-sheet{animation:dr-fade-in .2s ease}}
@keyframes dr-fade-in{from{opacity:0}}
`],
  [['ios-alert', 'ios-alert-title', 'ios-alert-message', 'ios-alert-actions'], `
.ios-alert{position:fixed;left:50%;top:50%;z-index:52;width:270px;transform:translate(-50%,-50%);border-radius:14px;overflow:hidden;text-align:center;background:rgba(37,37,39,.82);-webkit-backdrop-filter:blur(30px) saturate(180%);backdrop-filter:blur(30px) saturate(180%);animation:dr-alert-in .3s var(--dr-ease)}
.ios-alert-title{padding:19px 16px 0;font-size:1.0625rem;font-weight:600}
.ios-alert-message{padding:2px 16px 19px;font-size:0.8125rem;line-height:1.125rem}
.ios-alert-actions{display:flex;border-top:0.5px solid var(--dr-separator)}
.ios-alert-actions>*{flex:1;min-height:44px;color:var(--dr-tint);font-size:1.0625rem}
.ios-alert-actions>*+*{border-left:0.5px solid var(--dr-separator)}
.ios-alert-actions>[data-varsayilan],.ios-alert-actions>[data-default]{font-weight:600}
@keyframes dr-alert-in{from{opacity:0;transform:translate(-50%,-50%) scale(1.15)}}
@media (prefers-reduced-motion:reduce){.ios-alert{animation:dr-fade-in .2s ease}}
`],
  [['ios-slider'], `
.ios-slider{appearance:none;-webkit-appearance:none;width:100%;height:28px;background:transparent;--v:50%}
.ios-slider::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:linear-gradient(var(--dr-tint),var(--dr-tint)) 0/var(--v) 100% no-repeat,var(--dr-fill)}
.ios-slider::-webkit-slider-thumb{-webkit-appearance:none;width:28px;height:28px;margin-top:-12px;border-radius:50%;background:#fff;box-shadow:0 0.5px 4px rgba(0,0,0,.12),0 6px 13px rgba(0,0,0,.12)}
.ios-slider::-moz-range-track{height:4px;border-radius:2px;background:var(--dr-fill)}
.ios-slider::-moz-range-progress{height:4px;border-radius:2px;background:var(--dr-tint)}
.ios-slider::-moz-range-thumb{width:28px;height:28px;border:0;border-radius:50%;background:#fff}
`],
  [['ios-progress'], `
.ios-progress{appearance:none;-webkit-appearance:none;width:100%;height:4px;border-radius:2px;overflow:hidden;background:var(--dr-fill)}
.ios-progress::-webkit-progress-bar{background:var(--dr-fill)}
.ios-progress::-webkit-progress-value{background:var(--dr-tint);border-radius:2px;transition:width .3s var(--dr-ease)}
.ios-progress::-moz-progress-bar{background:var(--dr-tint)}
`],
  [['ios-spinner'], `
.ios-spinner{width:20px;height:20px;border-radius:50%;background:conic-gradient(from 0deg,transparent 10%,var(--dr-gray));-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 2px));mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 2px));animation:dr-spin .9s steps(12) infinite}
@keyframes dr-spin{to{transform:rotate(1turn)}}
`],
];
