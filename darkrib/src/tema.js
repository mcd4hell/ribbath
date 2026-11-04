// darkrib teması: iOS sistem renkleri (koyu görünüm), OLED siyah yüzeyler,
// iOS yazı stilleri ve Tailwind ölçekleri.

/** iOS koyu mod sistem renkleri */
export const sistemRenkleri = {
  blue: '#0A84FF',
  green: '#30D158',
  indigo: '#5E5CE6',
  orange: '#FF9F0A',
  pink: '#FF375F',
  purple: '#BF5AF2',
  red: '#FF453A',
  teal: '#40CBE0',
  yellow: '#FFD60A',
  mint: '#63E6E2',
  cyan: '#64D2FF',
  brown: '#AC8E68',
};

/** iOS gri tonları, Tailwind gri ölçeğine yerleştirilmiş */
export const gri = {
  50: '#F2F2F7', 100: '#E5E5EA', 200: '#D1D1D6', 300: '#C7C7CC', 400: '#AEAEB2',
  500: '#8E8E93', 600: '#636366', 700: '#48484A', 800: '#3A3A3C', 900: '#2C2C2E', 950: '#1C1C1E',
};

/** Tailwind renk adları -> en yakın iOS sistem rengi (uyumluluk için) */
export const takmaAdlar = {
  sky: 'cyan', emerald: 'green', lime: 'green', amber: 'yellow', rose: 'pink',
  violet: 'indigo', fuchsia: 'purple', slate: 'gray', zinc: 'gray', neutral: 'gray', stone: 'gray',
};

/** Anlamsal renkler (iOS: label, separator, fill, systemBackground) */
export const anlamsal = {
  label: '#FFFFFF',
  'label-2': 'rgba(235,235,245,.6)',
  'label-3': 'rgba(235,235,245,.3)',
  'label-4': 'rgba(235,235,245,.16)',
  separator: 'rgba(84,84,88,.6)',
  'separator-opaque': '#38383A',
  fill: 'rgba(120,120,128,.36)',
  'fill-2': 'rgba(120,120,128,.32)',
  'fill-3': 'rgba(118,118,128,.24)',
  'fill-4': 'rgba(118,118,128,.18)',
  surface: '#000000',
  'surface-2': '#1C1C1E',
  'surface-3': '#2C2C2E',
  'surface-4': '#3A3A3C',
  tint: 'var(--dr-tint-base)',
};

/** Açık tonlar beyazla, koyu tonlar siyahla karıştırılır (500 = sistem rengi) */
export const tonKarisimi = {
  50: ['white', 88], 100: ['white', 76], 200: ['white', 58], 300: ['white', 40], 400: ['white', 20],
  500: null,
  600: ['black', 16], 700: ['black', 32], 800: ['black', 48], 900: ['black', 62], 950: ['black', 76],
};

export const yaziBoyutlari = {
  xs: ['0.75rem', '1rem'], sm: ['0.875rem', '1.25rem'], base: ['1rem', '1.5rem'], lg: ['1.125rem', '1.75rem'],
  xl: ['1.25rem', '1.75rem'], '2xl': ['1.5rem', '2rem'], '3xl': ['1.875rem', '2.25rem'], '4xl': ['2.25rem', '2.5rem'],
  '5xl': ['3rem', '1'], '6xl': ['3.75rem', '1'], '7xl': ['4.5rem', '1'], '8xl': ['6rem', '1'], '9xl': ['8rem', '1'],
};

/** iOS yazı stilleri (Dynamic Type "Large" varsayılanı): [boyut, satır, harf aralığı, kalınlık] */
export const iosYaziStilleri = {
  'large-title': ['2.125rem', '2.5625rem', '0.023em', 700],
  'title-1': ['1.75rem', '2.125rem', '0.013em', 700],
  'title-2': ['1.375rem', '1.75rem', '-0.012em', 700],
  'title-3': ['1.25rem', '1.5625rem', '-0.022em', 600],
  headline: ['1.0625rem', '1.375rem', '-0.024em', 600],
  body: ['1.0625rem', '1.375rem', '-0.024em', 400],
  callout: ['1rem', '1.3125rem', '-0.02em', 400],
  subheadline: ['0.9375rem', '1.25rem', '-0.015em', 400],
  footnote: ['0.8125rem', '1.125rem', '-0.006em', 400],
  'caption-1': ['0.75rem', '1rem', '0', 400],
  'caption-2': ['0.6875rem', '0.8125rem', '0.006em', 400],
};

export const fontlar = {
  sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", system-ui, "Segoe UI Variable Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  display: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro", system-ui, "Segoe UI Variable Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  rounded: 'ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", sans-serif',
  serif: 'ui-serif, "New York", Georgia, Cambria, "Times New Roman", serif',
  mono: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
};

export const kalinliklar = { thin: 100, extralight: 200, light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 };

export const kesmeNoktalari = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 };

export const koseler = {
  none: '0', sm: '0.25rem', '': '0.375rem', md: '0.5rem', lg: '0.625rem', xl: '0.75rem', '2xl': '1rem', '3xl': '1.5rem', full: '9999px',
  ios: '0.625rem', 'ios-lg': '1rem', 'ios-xl': '1.375rem',
};

export const golgeler = {
  sm: '0 1px 2px 0 rgba(0,0,0,.6)',
  '': '0 1px 3px 0 rgba(0,0,0,.6), 0 1px 2px -1px rgba(0,0,0,.6)',
  md: '0 4px 8px -2px rgba(0,0,0,.65), 0 2px 4px -2px rgba(0,0,0,.6)',
  lg: '0 10px 20px -4px rgba(0,0,0,.7), 0 4px 8px -4px rgba(0,0,0,.6)',
  xl: '0 20px 32px -8px rgba(0,0,0,.75), 0 8px 12px -6px rgba(0,0,0,.6)',
  '2xl': '0 28px 56px -12px rgba(0,0,0,.85)',
  none: '0 0 #0000',
};

export const maksGenislik = {
  xs: '20rem', sm: '24rem', md: '28rem', lg: '32rem', xl: '36rem', '2xl': '42rem', '3xl': '48rem', '4xl': '56rem',
  '5xl': '64rem', '6xl': '72rem', '7xl': '80rem', full: '100%', none: 'none', prose: '65ch', min: 'min-content', max: 'max-content', fit: 'fit-content',
  'screen-sm': '640px', 'screen-md': '768px', 'screen-lg': '1024px', 'screen-xl': '1280px', 'screen-2xl': '1536px',
};

/** iOS hareket eğrileri */
export const egriler = {
  linear: 'linear',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
  out: 'cubic-bezier(0, 0, 0.2, 1)',
  'in-out': 'cubic-bezier(0.4, 0, 0.2, 1)',
  ios: 'cubic-bezier(0.32, 0.72, 0, 1)',
  spring: 'cubic-bezier(0.34, 1.36, 0.64, 1)',
};

/** Yazı tipi alt kümeleri için unicode aralıkları (Google Fonts ile aynı) */
export const UNICODE = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF',
};
