// darkrib: Tailwind uyumlu, OLED koyu, iOS tarzı utility CSS üreticisi.
// İçerikteki sınıf adlarını tarar ve yalnızca kullanılanlar için CSS üretir.
import {
  sistemRenkleri, gri, takmaAdlar, anlamsal, tonKarisimi, yaziBoyutlari, iosYaziStilleri, fontlar,
  kalinliklar, kesmeNoktalari, koseler, golgeler, maksGenislik, egriler,
} from './tema.js';
import { preflight, bilesenler, degiskenler, fontYuzleri } from './ios.js';

export * as tema from './tema.js';

// ------------------------------------------------------------------ tarama

const TOKEN = /[^\s"'`<>{}=;,\\]+/g;

/** Metindeki olası sınıf adlarını çıkarır. */
export function tara(metin, kume = new Set()) {
  for (let t of metin.match(TOKEN) || []) {
    if (t.startsWith('class:')) t = t.slice(6);
    t = t.replace(/^\(+/, '');
    if (!t.includes('[')) t = t.replace(/[).:]+$/, '');
    if (t.length < 2 || t.length > 120 || !/^[!a-z@[-]/.test(t)) continue;
    kume.add(t);
  }
  return kume;
}

// ------------------------------------------------------------------ yardımcılar

const kacis = (s) => s.replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~]/g, '\\$&');
const keyfi = (v) => (v && v[0] === '[' && v.endsWith(']') ? v.slice(1, -1).replace(/_/g, ' ') : null);

function bosluk(v) {
  if (v == null) return null;
  const k = keyfi(v);
  if (k) return k;
  if (v === 'px') return '1px';
  if (v === '0') return '0';
  if (/^\d+(\.\d+)?$/.test(v)) return `${+v * 0.25}rem`;
  return null;
}

function boyut(v, eksen) {
  const b = bosluk(v);
  if (b) return b;
  const k = {
    auto: 'auto', full: '100%', min: 'min-content', max: 'max-content', fit: 'fit-content',
    screen: eksen === 'y' ? '100vh' : '100vw', svh: '100svh', lvh: '100lvh', dvh: '100dvh', svw: '100svw', dvw: '100dvw',
  }[v];
  if (k) return k;
  const m = /^(\d+)\/(\d+)$/.exec(v || '');
  if (m) return `${+((m[1] / m[2]) * 100).toFixed(6)}%`;
  return null;
}

/** Renk adı -> CSS değeri. "blue", "blue-300", "label-2", "red/50", "[#123]" */
export function renk(v) {
  if (!v) return null;
  let saydam = null;
  const sl = /^(.*)\/(\d{1,3}|\[[^\]]+\])$/.exec(v);
  if (sl && !v.startsWith('[') ) { v = sl[1]; saydam = keyfi(sl[2]) || `${sl[2]}%`; }
  else if (sl && v.startsWith('[') && sl[1].endsWith(']')) { v = sl[1]; saydam = keyfi(sl[2]) || `${sl[2]}%`; }
  let c = null;
  const k = keyfi(v);
  if (k) c = k;
  else if (v === 'transparent') c = 'transparent';
  else if (v === 'current') c = 'currentColor';
  else if (v === 'inherit') c = 'inherit';
  else if (v === 'black') c = '#000';
  else if (v === 'white') c = '#fff';
  else if (v in anlamsal) c = `var(--dr-${v})`;
  else {
    const m = /^([a-z]+)(?:-(\d{2,3}))?$/.exec(v);
    if (!m) return null;
    let ad = takmaAdlar[m[1]] || m[1];
    const ton = m[2];
    if (ad === 'gray') {
      if (!ton) c = 'var(--dr-gray)';
      else if (ton in gri) c = `var(--dr-gray-${ton})`;
      else return null;
    } else if (ad in sistemRenkleri) {
      if (!ton || ton === '500') c = `var(--dr-${ad})`;
      else if (ton in tonKarisimi) { const [ile, y] = tonKarisimi[ton]; c = `color-mix(in oklab,var(--dr-${ad}),${ile} ${y}%)`; }
      else return null;
    } else return null;
  }
  return saydam ? `color-mix(in srgb,${c} ${saydam},transparent)` : c;
}

const kose = (v) => (v in koseler ? koseler[v] : keyfi(v));

// ------------------------------------------------------------------ kurallar

/** Sıra önemlidir: sonra gelen kural aynı özelliği ezer (p-4 < px-2 < pt-1). */
const KURALLAR = [];
const s = (ad, d) => KURALLAR.push([new RegExp('^' + ad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), () => d]);
const r = (re, fn) => KURALLAR.push([re, fn]);
const ck = (v) => (v ? `-(${v})` : '');

// Düzen
for (const [a, d] of Object.entries({
  block: 'display:block', 'inline-block': 'display:inline-block', inline: 'display:inline', flex: 'display:flex',
  'inline-flex': 'display:inline-flex', grid: 'display:grid', 'inline-grid': 'display:inline-grid', contents: 'display:contents',
  table: 'display:table', 'flow-root': 'display:flow-root', hidden: 'display:none',
  static: 'position:static', fixed: 'position:fixed', absolute: 'position:absolute', relative: 'position:relative', sticky: 'position:sticky',
  visible: 'visibility:visible', invisible: 'visibility:hidden', isolate: 'isolation:isolate',
  'sr-only': 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0',
})) s(a, d);
r(/^container$/, () => 'width:100%;margin-inline:auto;padding-inline:max(16px,env(safe-area-inset-left));max-width:80rem');
r(/^(-?)(inset|inset-x|inset-y|top|right|bottom|left|start|end)-(.+)$/, (m) => {
  const v = boyut(m[3]);
  if (!v) return null;
  const val = m[1] ? `calc(${v} * -1)` : v;
  const p = { inset: ['inset'], 'inset-x': ['left', 'right'], 'inset-y': ['top', 'bottom'], start: ['inset-inline-start'], end: ['inset-inline-end'] }[m[2]] || [m[2]];
  return p.map((x) => `${x}:${val}`).join(';');
});
r(/^z-(.+)$/, (m) => (/^\d+$/.test(m[1]) || m[1] === 'auto' ? `z-index:${m[1]}` : keyfi(m[1]) ? `z-index:${keyfi(m[1])}` : null));
r(/^order-(.+)$/, (m) => ({ first: 'order:-9999', last: 'order:9999', none: 'order:0' }[m[1]] || (/^\d+$/.test(m[1]) ? `order:${m[1]}` : null)));

// Flex & grid
for (const [a, d] of Object.entries({
  'flex-row': 'flex-direction:row', 'flex-row-reverse': 'flex-direction:row-reverse', 'flex-col': 'flex-direction:column',
  'flex-col-reverse': 'flex-direction:column-reverse', 'flex-wrap': 'flex-wrap:wrap', 'flex-nowrap': 'flex-wrap:nowrap',
  'flex-1': 'flex:1 1 0%', 'flex-auto': 'flex:1 1 auto', 'flex-initial': 'flex:0 1 auto', 'flex-none': 'flex:none',
  grow: 'flex-grow:1', 'grow-0': 'flex-grow:0', shrink: 'flex-shrink:1', 'shrink-0': 'flex-shrink:0',
  'grid-flow-row': 'grid-auto-flow:row', 'grid-flow-col': 'grid-auto-flow:column', 'grid-flow-dense': 'grid-auto-flow:dense',
  'col-auto': 'grid-column:auto', 'col-span-full': 'grid-column:1 / -1', 'row-span-full': 'grid-row:1 / -1',
})) s(a, d);
r(/^basis-(.+)$/, (m) => { const v = boyut(m[1]); return v && `flex-basis:${v}`; });
r(/^grid-(cols|rows)-(.+)$/, (m) => {
  const p = m[1] === 'cols' ? 'grid-template-columns' : 'grid-template-rows';
  if (/^\d+$/.test(m[2])) return `${p}:repeat(${m[2]},minmax(0,1fr))`;
  if (m[2] === 'none') return `${p}:none`;
  const k = keyfi(m[2]);
  return k && `${p}:${k}`;
});
r(/^(col|row)-span-(\d+)$/, (m) => `grid-${m[1] === 'col' ? 'column' : 'row'}:span ${m[2]} / span ${m[2]}`);
r(/^(col|row)-(start|end)-(\d+|auto)$/, (m) => `grid-${m[1] === 'col' ? 'column' : 'row'}-${m[2]}:${m[3]}`);
const HIZA = { start: 'flex-start', end: 'flex-end', center: 'center', between: 'space-between', around: 'space-around', evenly: 'space-evenly', stretch: 'stretch', baseline: 'baseline', normal: 'normal' };
r(/^justify-(start|end|center|between|around|evenly|stretch|normal)$/, (m) => `justify-content:${HIZA[m[1]]}`);
r(/^justify-items-(start|end|center|stretch)$/, (m) => `justify-items:${m[1]}`);
r(/^justify-self-(auto|start|end|center|stretch)$/, (m) => `justify-self:${m[1]}`);
r(/^items-(start|end|center|baseline|stretch)$/, (m) => `align-items:${HIZA[m[1]]}`);
r(/^content-(start|end|center|between|around|evenly|stretch|normal)$/, (m) => `align-content:${HIZA[m[1]]}`);
r(/^self-(auto|start|end|center|stretch|baseline)$/, (m) => `align-self:${m[1] === 'auto' ? 'auto' : HIZA[m[1]]}`);
r(/^place-(content|items|self)-(start|end|center|stretch|between|around|evenly|auto)$/, (m) => `place-${m[1]}:${HIZA[m[2]] || m[2]}`);
r(/^gap-(x-|y-)?(.+)$/, (m) => { const v = bosluk(m[2]); return v && `${m[1] === 'x-' ? 'column-gap' : m[1] === 'y-' ? 'row-gap' : 'gap'}:${v}`; });

// Boşluk (p < px/py < pt...; m aynı)
const KENAR = { '': [''], x: ['-left', '-right'], y: ['-top', '-bottom'], t: ['-top'], r: ['-right'], b: ['-bottom'], l: ['-left'], s: ['-inline-start'], e: ['-inline-end'] };
for (const yon of ['', 'x', 'y', 't', 'r', 'b', 'l', 's', 'e']) {
  r(new RegExp(`^p${yon}-(.+)$`), (m) => {
    if (m[1] === 'safe') {
      const e = { '': ['top', 'right', 'bottom', 'left'], x: ['left', 'right'], y: ['top', 'bottom'], t: ['top'], r: ['right'], b: ['bottom'], l: ['left'] }[yon];
      return e && e.map((x) => `padding-${x}:env(safe-area-inset-${x})`).join(';');
    }
    const v = bosluk(m[1]);
    return v && KENAR[yon].map((x) => `padding${x}:${v}`).join(';');
  });
}
for (const yon of ['', 'x', 'y', 't', 'r', 'b', 'l', 's', 'e']) {
  r(new RegExp(`^(-?)m${yon}-(.+)$`), (m) => {
    let v = m[2] === 'auto' ? 'auto' : bosluk(m[2]);
    if (!v) return null;
    if (m[1]) v = `calc(${v} * -1)`;
    return KENAR[yon].map((x) => `margin${x}:${v}`).join(';');
  });
}
r(/^(-?)space-(x|y)-(.+)$/, (m) => {
  let v = bosluk(m[3]);
  if (!v) return null;
  if (m[1]) v = `calc(${v} * -1)`;
  return { d: m[2] === 'x' ? `margin-inline-start:${v}` : `margin-top:${v}`, ek: ' > :not(:first-child)' };
});

// Boyut
r(/^(w|h|min-w|min-h|max-h|size)-(.+)$/, (m) => {
  const eksen = m[1].includes('h') ? 'y' : 'x';
  const v = boyut(m[2], eksen) ?? (m[1] === 'max-h' && m[2] === 'none' ? 'none' : null);
  if (!v) return null;
  if (m[1] === 'size') return `width:${v};height:${v}`;
  return `${{ w: 'width', h: 'height', 'min-w': 'min-width', 'min-h': 'min-height', 'max-h': 'max-height' }[m[1]]}:${v}`;
});
r(/^max-w-(.+)$/, (m) => { const v = maksGenislik[m[1]] ?? boyut(m[1]); return v && `max-width:${v}`; });
r(/^aspect-(.+)$/, (m) => ({ auto: 'aspect-ratio:auto', square: 'aspect-ratio:1 / 1', video: 'aspect-ratio:16 / 9' }[m[1]] || (keyfi(m[1]) ? `aspect-ratio:${keyfi(m[1])}` : /^\d+\/\d+$/.test(m[1]) ? `aspect-ratio:${m[1].replace('/', ' / ')}` : null)));

// Yazı
for (const [a, f] of Object.entries(fontlar)) s(`font-${a}`, `font-family:${a === 'sans' || a === 'display' ? `var(--dr-font-${a})` : f}`);
for (const [a, w] of Object.entries(kalinliklar)) s(`font-${a}`, `font-weight:${w}`);
r(/^text-(.+)$/, (m) => {
  const v = m[1];
  if (v in yaziBoyutlari) return `font-size:${yaziBoyutlari[v][0]};line-height:${yaziBoyutlari[v][1]}`;
  if (v in iosYaziStilleri) {
    const [fs, lh, ls, fw] = iosYaziStilleri[v];
    return `font-size:${fs};line-height:${lh};letter-spacing:${ls === '0' ? 0 : `calc(${ls} * var(--dr-ls))`};font-weight:${fw}${v === 'large-title' || v.startsWith('title') ? ';font-family:var(--dr-font-display)' : ''}`;
  }
  if (['left', 'center', 'right', 'justify', 'start', 'end'].includes(v)) return `text-align:${v}`;
  if (['wrap', 'nowrap', 'balance', 'pretty'].includes(v)) return `text-wrap:${v}`;
  if (v === 'ellipsis') return 'text-overflow:ellipsis';
  if (v === 'clip') return 'text-overflow:clip';
  const k = keyfi(v);
  if (k && /^(\d|\.|calc|clamp|min|max|var)/.test(k) && !/^#/.test(k)) return `font-size:${k}`;
  const c = renk(v);
  return c && `color:${c}`;
});
for (const [a, d] of Object.entries({
  italic: 'font-style:italic', 'not-italic': 'font-style:normal', uppercase: 'text-transform:uppercase', lowercase: 'text-transform:lowercase',
  capitalize: 'text-transform:capitalize', 'normal-case': 'text-transform:none', underline: 'text-decoration-line:underline',
  'line-through': 'text-decoration-line:line-through', 'no-underline': 'text-decoration-line:none',
  truncate: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap', 'tabular-nums': 'font-variant-numeric:tabular-nums',
  'proportional-nums': 'font-variant-numeric:proportional-nums', antialiased: '-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale',
  'break-words': 'overflow-wrap:break-word', 'break-all': 'word-break:break-all', 'break-keep': 'word-break:keep-all',
  'whitespace-normal': 'white-space:normal', 'whitespace-nowrap': 'white-space:nowrap', 'whitespace-pre': 'white-space:pre',
  'whitespace-pre-line': 'white-space:pre-line', 'whitespace-pre-wrap': 'white-space:pre-wrap',
  'list-disc': 'list-style-type:disc', 'list-decimal': 'list-style-type:decimal', 'list-none': 'list-style-type:none', 'list-inside': 'list-style-position:inside',
  'align-middle': 'vertical-align:middle', 'align-top': 'vertical-align:top', 'align-bottom': 'vertical-align:bottom', 'align-baseline': 'vertical-align:baseline',
})) s(a, d);
r(/^leading-(.+)$/, (m) => {
  const v = { none: '1', tight: '1.25', snug: '1.375', normal: '1.5', relaxed: '1.625', loose: '2' }[m[1]] ?? bosluk(m[1]);
  return v && `line-height:${v}`;
});
r(/^tracking-(.+)$/, (m) => {
  const v = { tighter: '-0.04em', tight: '-0.025em', normal: '0', wide: '0.025em', wider: '0.05em', widest: '0.1em' }[m[1]] ?? keyfi(m[1]);
  return v && `letter-spacing:${v}`;
});
r(/^line-clamp-(\d+|none)$/, (m) => (m[1] === 'none' ? '-webkit-line-clamp:unset;overflow:visible;display:block' : `overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${m[1]}`));
r(/^decoration-(.+)$/, (m) => {
  if (/^\d+$/.test(m[1])) return `text-decoration-thickness:${m[1]}px`;
  const c = renk(m[1]);
  return c && `text-decoration-color:${c}`;
});
r(/^underline-offset-(\d+)$/, (m) => `text-underline-offset:${m[1]}px`);
r(/^indent-(.+)$/, (m) => { const v = bosluk(m[1]); return v && `text-indent:${v}`; });

// Arka plan, kenarlık, renkler
r(/^bg-(.+)$/, (m) => {
  const v = m[1];
  if (v === 'none') return 'background-image:none';
  if (/^gradient-to-(t|tr|r|br|b|bl|l|tl)$/.test(v)) {
    const y = { t: 'top', tr: 'top right', r: 'right', br: 'bottom right', b: 'bottom', bl: 'bottom left', l: 'left', tl: 'top left' }[v.slice(12)];
    return `background-image:linear-gradient(to ${y},var(--dr-from,transparent),var(--dr-via,var(--dr-from,transparent)),var(--dr-to,transparent))`;
  }
  if (['cover', 'contain', 'auto'].includes(v)) return `background-size:${v}`;
  if (v === 'center') return 'background-position:center';
  if (v === 'no-repeat') return 'background-repeat:no-repeat';
  if (v === 'fixed') return 'background-attachment:fixed';
  const k = keyfi(v);
  if (k && /^url\(/.test(k)) return `background-image:${k}`;
  const c = renk(v);
  return c && `background-color:${c}`;
});
r(/^(from|via|to)-(.+)$/, (m) => { const c = renk(m[2]); return c && `--dr-${m[1]}:${c}`; });
r(/^bg-clip-(text|border|padding|content)$/, (m) => `-webkit-background-clip:${m[1]};background-clip:${m[1]}`);
r(/^tint-(.+)$/, (m) => { const c = renk(m[1]); return c && `--dr-tint:${c}`; });
r(/^(fill|stroke)-(.+)$/, (m) => {
  if (m[1] === 'stroke' && /^\d+$/.test(m[2])) return `stroke-width:${m[2]}`;
  if (m[2] === 'none') return `${m[1]}:none`;
  const c = renk(m[2]);
  return c && `${m[1]}:${c}`;
});
r(/^accent-(.+)$/, (m) => { const c = renk(m[1]); return c && `accent-color:${c}`; });
r(/^caret-(.+)$/, (m) => { const c = renk(m[1]); return c && `caret-color:${c}`; });

r(/^border(?:-(x|y|t|r|b|l|s|e))?(?:-(.+))?$/, (m) => {
  const yon = m[1] ? { x: ['-left', '-right'], y: ['-top', '-bottom'], t: ['-top'], r: ['-right'], b: ['-bottom'], l: ['-left'], s: ['-inline-start'], e: ['-inline-end'] }[m[1]] : [''];
  const v = m[2];
  if (v == null) return yon.map((x) => `border${x}-width:1px`).join(';');
  if (/^\d+$/.test(v)) return yon.map((x) => `border${x}-width:${v}px`).join(';');
  if (v === 'hairline') return yon.map((x) => `border${x}-width:0.5px`).join(';');
  if (!m[1] && ['solid', 'dashed', 'dotted', 'double', 'none', 'hidden'].includes(v)) return `border-style:${v}`;
  const k = keyfi(v);
  if (k && /^\d/.test(k)) return yon.map((x) => `border${x}-width:${k}`).join(';');
  const c = renk(v);
  return c && yon.map((x) => `border${x}-color:${c}`).join(';');
});
r(/^divide-(x|y)(?:-(\d+|hairline))?$/, (m) => {
  const w = m[2] === 'hairline' ? '0.5px' : m[2] ? `${m[2]}px` : '1px';
  return { d: m[1] === 'x' ? `border-inline-start-width:${w};border-style:solid` : `border-top-width:${w};border-style:solid`, ek: ' > :not(:first-child)' };
});
r(/^divide-(.+)$/, (m) => { const c = renk(m[1]); return c && { d: `border-color:${c}`, ek: ' > :not(:first-child)' }; });
r(/^rounded(?:-(t|r|b|l|tl|tr|br|bl|s|e))?(?:-(.+))?$/, (m) => {
  const v = kose(m[2] ?? '');
  if (v == null) return null;
  const k = {
    t: ['top-left', 'top-right'], r: ['top-right', 'bottom-right'], b: ['bottom-right', 'bottom-left'], l: ['top-left', 'bottom-left'],
    tl: ['top-left'], tr: ['top-right'], br: ['bottom-right'], bl: ['bottom-left'], s: ['start-start', 'end-start'], e: ['start-end', 'end-end'],
  }[m[1]];
  const d = k ? k.map((x) => `border-${x}-radius:${v}`).join(';') : `border-radius:${v}`;
  // iOS "sürekli" köşeler (destekleyen tarayıcılarda)
  return (m[2] || '').startsWith('ios') ? { d, destek: ['corner-shape:squircle', '(corner-shape: squircle)'] } : d;
});
r(/^outline-none$/, () => 'outline:2px solid transparent;outline-offset:2px');
r(/^outline(?:-(\d+))?$/, (m) => `outline-style:solid;outline-width:${m[1] ?? 1}px`);
r(/^outline-offset-(\d+)$/, (m) => `outline-offset:${m[1]}px`);
r(/^outline-(.+)$/, (m) => { const c = renk(m[1]); return c && `outline-color:${c}`; });
r(/^ring(?:-(\d+))?$/, (m) => `box-shadow:0 0 0 ${m[1] ?? 3}px var(--dr-ring-color)`);
r(/^ring-inset$/, () => '--dr-ring-inset:inset');
r(/^ring-(.+)$/, (m) => { const c = renk(m[1]); return c && `--dr-ring-color:${c}`; });

// Efektler
r(/^shadow(?:-(.+))?$/, (m) => {
  const v = golgeler[m[1] ?? ''];
  if (v) return `box-shadow:${v}`;
  if (m[1] === 'inner') return 'box-shadow:inset 0 2px 4px 0 rgba(0,0,0,.5)';
  const c = renk(m[1]);
  return c && `--dr-shadow-color:${c}`;
});
r(/^opacity-(\d+)$/, (m) => `opacity:${m[1] / 100}`);
r(/^mix-blend-(.+)$/, (m) => `mix-blend-mode:${m[1]}`);
const BULANIK = { none: '0', sm: '4px', '': '8px', md: '12px', lg: '16px', xl: '24px', '2xl': '40px', '3xl': '64px' };
r(/^blur(?:-(.+))?$/, (m) => { const v = BULANIK[m[1] ?? ''] ?? keyfi(m[1]); return v != null && `filter:blur(${v})`; });
r(/^backdrop-blur(?:-(.+))?$/, (m) => { const v = BULANIK[m[1] ?? ''] ?? keyfi(m[1]); return v != null && `-webkit-backdrop-filter:blur(${v});backdrop-filter:blur(${v})`; });
r(/^(grayscale|invert)(?:-0)?$/, (m) => `filter:${m[1]}(${m[0].endsWith('-0') ? 0 : 1})`);
r(/^brightness-(\d+)$/, (m) => `filter:brightness(${m[1] / 100})`);
// iOS malzemeleri (bulanık yarı saydam yüzeyler)
const MALZEME = {
  ultrathin: ['rgba(18,18,20,.36)', 20, 160], thin: ['rgba(22,22,24,.56)', 20, 170], regular: ['rgba(26,26,28,.72)', 30, 180],
  thick: ['rgba(28,28,30,.86)', 30, 180], chrome: ['rgba(22,22,24,.78)', 20, 180],
};
r(/^material-(ultrathin|thin|regular|thick|chrome)$/, (m) => {
  const [bg, b, sat] = MALZEME[m[1]];
  return `background-color:${bg};-webkit-backdrop-filter:blur(${b}px) saturate(${sat}%);backdrop-filter:blur(${b}px) saturate(${sat}%)`;
});
// Liquid Glass: gezinme ve kontrol katmanı için cam yüzeyler
const CAM_DOLGU = { '': 'var(--dr-glass-fill)', thin: 'rgba(58,58,64,.2)', thick: 'rgba(44,44,48,.62)', clear: 'rgba(255,255,255,.04)' };
r(/^glass(?:-(thin|thick|clear|tinted))?$/, (m) => {
  const dolgu = m[1] === 'tinted' ? 'color-mix(in srgb,var(--dr-tint) 34%,transparent)' : CAM_DOLGU[m[1] ?? ''];
  const blur = m[1] === 'clear' ? 'blur(6px) saturate(170%) brightness(1.1)' : 'var(--dr-glass-blur)';
  return `background:var(--dr-glass-sheen),${dolgu};-webkit-backdrop-filter:${blur};backdrop-filter:${blur};box-shadow:var(--dr-glass-edge)`;
});

// Geçiş ve hareket
r(/^transition(?:-(all|colors|opacity|shadow|transform|none))?$/, (m) => {
  const p = {
    undefined: 'color,background-color,border-color,text-decoration-color,fill,stroke,opacity,box-shadow,transform,translate,scale,rotate,filter,backdrop-filter',
    all: 'all', colors: 'color,background-color,border-color,text-decoration-color,fill,stroke', opacity: 'opacity', shadow: 'box-shadow',
    transform: 'transform,translate,scale,rotate', none: 'none',
  }[m[1]];
  return m[1] === 'none' ? 'transition-property:none' : `transition-property:${p};transition-timing-function:var(--dr-ease);transition-duration:200ms`;
});
r(/^duration-(\d+)$/, (m) => `transition-duration:${m[1]}ms`);
r(/^delay-(\d+)$/, (m) => `transition-delay:${m[1]}ms`);
r(/^ease-(.+)$/, (m) => { const v = egriler[m[1]] ?? keyfi(m[1]); return v && `transition-timing-function:${v}`; });
r(/^animate-(spin|pulse|none)$/, (m) => ({ spin: { d: 'animation:dr-spin 1s linear infinite', kf: '@keyframes dr-spin{to{transform:rotate(1turn)}}' }, pulse: { d: 'animation:dr-pulse 2s var(--dr-ease) infinite', kf: '@keyframes dr-pulse{50%{opacity:.5}}' }, none: 'animation:none' }[m[1]]));
r(/^(-?)scale-(x-|y-)?(\d+)$/, (m) => {
  const v = (m[1] ? -1 : 1) * (m[3] / 100);
  return m[2] === 'x-' ? `scale:${v} 1` : m[2] === 'y-' ? `scale:1 ${v}` : `scale:${v}`;
});
r(/^(-?)rotate-(\d+)$/, (m) => `rotate:${m[1]}${m[2]}deg`);
r(/^(-?)translate-(x|y)-(.+)$/, (m) => {
  let v = boyut(m[3]);
  if (!v) return null;
  if (m[1]) v = `calc(${v} * -1)`;
  return `--dr-t${m[2]}:${v};translate:var(--dr-tx,0) var(--dr-ty,0)`;
});
r(/^origin-(.+)$/, (m) => `transform-origin:${m[1].replace('-', ' ')}`);

// Etkileşim & diğer
for (const [a, d] of Object.entries({
  'select-none': 'user-select:none;-webkit-user-select:none', 'select-text': 'user-select:text', 'select-all': 'user-select:all',
  'pointer-events-none': 'pointer-events:none', 'pointer-events-auto': 'pointer-events:auto',
  'resize-none': 'resize:none', resize: 'resize:both', 'resize-y': 'resize:vertical', 'resize-x': 'resize:horizontal',
  'appearance-none': 'appearance:none;-webkit-appearance:none',
  'snap-x': 'scroll-snap-type:x mandatory', 'snap-y': 'scroll-snap-type:y mandatory', 'snap-start': 'scroll-snap-align:start', 'snap-center': 'scroll-snap-align:center',
  'scroll-smooth': 'scroll-behavior:smooth', 'touch-none': 'touch-action:none', 'touch-pan-y': 'touch-action:pan-y', 'touch-manipulation': 'touch-action:manipulation',
  'overscroll-none': 'overscroll-behavior:none', 'overscroll-contain': 'overscroll-behavior:contain',
  'object-cover': 'object-fit:cover', 'object-contain': 'object-fit:contain', 'object-center': 'object-position:center',
  'scrollbar-none': 'scrollbar-width:none', 'will-change-transform': 'will-change:transform',
})) s(a, d);
r(/^cursor-(.+)$/, (m) => `cursor:${m[1]}`);
r(/^overflow(-x|-y)?-(auto|hidden|visible|scroll|clip)$/, (m) => `overflow${m[1] || ''}:${m[2]}`);
r(/^columns-(\d+)$/, (m) => `columns:${m[1]}`);
r(/^scroll-(m|p)(t|b|x|y)?-(.+)$/, (m) => { const v = bosluk(m[3]); return v && `scroll-${m[1] === 'm' ? 'margin' : 'padding'}${m[2] ? { t: '-top', b: '-bottom', x: '-inline', y: '-block' }[m[2]] : ''}:${v}`; });

// Keyfi özellik: [mask-type:luminance]
r(/^\[([a-z-]+):(.+)\]$/, (m) => `${m[1]}:${m[2].replace(/_/g, ' ')}`);

// ------------------------------------------------------------------ varyantlar

const SOZDE = {
  hover: ':hover', focus: ':focus', 'focus-visible': ':focus-visible', 'focus-within': ':focus-within', active: ':active',
  visited: ':visited', disabled: ':disabled', enabled: ':enabled', checked: ':checked', required: ':required', invalid: ':invalid',
  'read-only': ':read-only', empty: ':empty', first: ':first-child', last: ':last-child', only: ':only-child', odd: ':nth-child(odd)',
  even: ':nth-child(even)', 'first-of-type': ':first-of-type', 'last-of-type': ':last-of-type', open: '[open]',
  placeholder: '::placeholder', selection: '::selection', marker: '::marker', file: '::file-selector-button',
  before: '::before', after: '::after', 'aria-selected': '[aria-selected=true]', 'aria-current': '[aria-current]',
  'aria-expanded': '[aria-expanded=true]', 'aria-pressed': '[aria-pressed=true]', 'aria-disabled': '[aria-disabled=true]',
};
const MEDYA = {
  'motion-safe': '(prefers-reduced-motion:no-preference)', 'motion-reduce': '(prefers-reduced-motion:reduce)',
  portrait: '(orientation:portrait)', landscape: '(orientation:landscape)', standalone: '(display-mode:standalone)',
  'contrast-more': '(prefers-contrast:more)', print: 'print', touch: '(pointer:coarse)', fine: '(pointer:fine)',
};

function parcala(token) {
  const parts = [];
  let depth = 0, buf = '';
  for (const ch of token) {
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    if (ch === ':' && depth === 0) { parts.push(buf); buf = ''; } else buf += ch;
  }
  parts.push(buf);
  return parts;
}

/** Tek bir sınıf -> { sira, css } ya da null */
function sinifCss(token) {
  const parts = parcala(token);
  let util = parts.pop();
  let onemli = false;
  if (util.startsWith('!')) { onemli = true; util = util.slice(1); }
  else if (util.endsWith('!')) { onemli = true; util = util.slice(0, -1); }

  let sonuc = null, sira = -1;
  for (let i = 0; i < KURALLAR.length; i++) {
    const m = KURALLAR[i][0].exec(util);
    if (!m) continue;
    const out = KURALLAR[i][1](m);
    if (out) { sonuc = out; sira = i; break; }
  }
  if (!sonuc) return null;
  let { d, ek = '', kf = '', destek = null } = typeof sonuc === 'string' ? { d: sonuc } : sonuc;
  if (onemli) d = d.split(';').map((x) => x + '!important').join(';');

  let sec = '.' + kacis(token);
  let suffix = '';
  let prefix = '';
  const medya = [];
  let bp = 0;
  let pseudoSayisi = 0;
  const bpler = Object.keys(kesmeNoktalari);
  for (const v of parts) {
    if (v in kesmeNoktalari) { medya.push(`(min-width:${kesmeNoktalari[v]}px)`); bp = Math.max(bp, bpler.indexOf(v) + 1); }
    else if (/^max-/.test(v) && v.slice(4) in kesmeNoktalari) { medya.push(`(max-width:${kesmeNoktalari[v.slice(4)] - 0.02}px)`); bp = Math.max(bp, 0.5); }
    else if (v in MEDYA) medya.push(MEDYA[v]);
    else if (v === 'hover') { medya.push('(hover:hover)'); suffix += ':hover'; pseudoSayisi++; }
    else if (v in SOZDE) { suffix += SOZDE[v]; pseudoSayisi++; }
    else if (/^group-/.test(v) && v.slice(6) in SOZDE) { prefix = `.group${SOZDE[v.slice(6)]} ` + prefix; pseudoSayisi++; }
    else if (/^peer-/.test(v) && v.slice(5) in SOZDE) { prefix = `.peer${SOZDE[v.slice(5)]} ~ ` + prefix; pseudoSayisi++; }
    else if (v === 'dark' || v === 'ios') { /* darkrib her zaman koyudur */ }
    else return null; // bilinmeyen varyant
  }
  if (suffix.includes('::before') || suffix.includes('::after')) d = `content:var(--dr-content,"");` + d;
  let css = `${prefix}${sec}${suffix}${ek}{${d}}`;
  if (destek) css += `@supports ${destek[1]}{${prefix}${sec}${suffix}${ek}{${destek[0]}}}`;
  for (const md of medya.reverse()) css = `@media ${md}{${css}}`;
  return { sira: bp * 100000 + sira * 10 + pseudoSayisi, css, kf };
}

// ------------------------------------------------------------------ üretim

/**
 * Sınıf adlarından CSS üretir.
 * @param {Iterable<string>|string} girdi sınıf kümesi ya da taranacak metin
 * @param {{ tint?: string, preflight?: boolean, bilesenler?: boolean, font?: { ad: string, yol?: string, agirliklar?: number[], altkumeler?: string[], harfAraligi?: number } }} secenekler
 */
export function olustur(girdi, { tint = sistemRenkleri.blue, preflight: pf = true, bilesenler: bl = true, font = null } = {}) {
  const siniflar = typeof girdi === 'string' ? tara(girdi) : new Set(girdi);
  const parcalar = [fontYuzleri(font), degiskenler(tint, font)].filter(Boolean);
  if (pf) parcalar.push(preflight.trim());
  if (bl) {
    for (const [tetik, css] of bilesenler) if (tetik.some((t) => siniflar.has(t))) parcalar.push(css.trim());
  }
  const kurallar = [];
  const keyframes = new Set();
  for (const t of siniflar) {
    const c = sinifCss(t);
    if (c) { kurallar.push(c); if (c.kf) keyframes.add(c.kf); }
  }
  kurallar.sort((a, b) => a.sira - b.sira);
  parcalar.push(...keyframes, ...kurallar.map((k) => k.css));
  return parcalar.join('\n');
}

/** Hangi sınıfların tanındığını döndürür (araçlar ve testler için). */
export function tani(siniflar) {
  return [...siniflar].filter((t) => sinifCss(t));
}

/** Basit CSS küçültücü */
export function kucult(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '').replace(/\s*([{};])\s*/g, '$1').replace(/;}/g, '}');
}
