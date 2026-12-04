# darkrib

**TR** · OLED koyu, iOS tarzı, **Tailwind ile aynı sınıf adlarını** kullanan utility CSS framework'ü.
Yalnızca koyu temadır: arka planlar OLED ekranlar için tam siyahtır, renkler iOS sistem renkleridir,
yazı stilleri iOS'un Dynamic Type ölçüleridir. CSS yalnızca içerikte geçen sınıflar için üretilir.

**EN** · An OLED-dark, iOS-style utility CSS framework with **Tailwind's class names**. Dark only:
true-black surfaces, iOS system colors, iOS text styles. CSS is generated on demand from the classes you use.

```
npx darkrib src -o stil.css --kucult        # tara + üret / scan + generate
npx darkrib src -o stil.css --izle          # izle / watch
npx darkrib src -o stil.css --tint=#FF9F0A  # vurgu rengi / accent
```

```js
import { olustur, tara, kucult } from 'darkrib';
const css = olustur(tara(htmlMetni), { tint: '#30D158' });
```

Ribbath içinde: `rib.config.js` → `darkrib: true` (ya da `{ tint: '#FF9F0A' }`).

## Liquid Glass

Gezinme ve kontrol katmanı Apple'ın Liquid Glass görünümündedir: yüzen cam sekme çubuğu, cam düğmeler,
cam başparmaklı anahtar ve kaydırıcı, cam sayfa ve uyarı. İçerik (liste, hücre, kart) okunaklılık için düz kalır.
*The navigation and controls layer uses Liquid Glass; content stays solid for legibility.*

| Sınıf | |
|---|---|
| `glass` `glass-thin` `glass-thick` `glass-clear` `glass-tinted` | cam yüzey: bulanıklık + doygunluk + parlama + kenar ışığı / glass surface |
| `ios-btn-glass` | cam düğme / glass button |

`--dr-glass-fill`, `--dr-glass-sheen`, `--dr-glass-blur`, `--dr-glass-edge` değişkenleriyle temalanır.
`prefers-reduced-transparency` açıkken cam opak olur. *Becomes opaque under reduced transparency.*

## Yazı tipi / Font

```js
olustur(siniflar, { font: { ad: 'Poppins', yol: '/fonts/poppins', agirliklar: [400, 500, 600, 700] } });
```

`/fonts/poppins-<ağırlık>-latin.woff2` ve `-latin-ext.woff2` için `@font-face` üretir (Türkçe karakterler latin-ext'te),
`font-sans` / `font-display`'i bu aileye çevirir ve SF için ayarlı harf aralıklarını `harfAraligi` (varsayılan 0.35) ile ölçekler.
*Emits self-hosted `@font-face` rules and scales SF-tuned tracking for wider faces.*

Değişken bir WOFF2 dosyası için `agirlikAraligi` kullanılır. Aşağıdaki ayar `/fonts/montserrat.woff2` için 400–700 ağırlıklarını kapsayan tek bir `@font-face` üretir.

```js
olustur(siniflar, { font: { ad: 'Montserrat', yol: '/fonts/montserrat', agirlikAraligi: '400 700' } });
```

## Tailwind ile aynı / Same as Tailwind

Düzen, flex/grid, boşluk, boyut, yazı, renk, kenarlık, köşe, gölge, opaklık, filtre, geçiş, dönüşüm…
`flex items-center gap-4 px-6 py-3 rounded-2xl bg-blue/20 text-label md:grid-cols-3 hover:opacity-80 w-[calc(100%-2rem)]`

Varyantlar / variants: `hover:` (yalnızca fareli cihazlarda / pointer devices only), `focus:`, `focus-visible:`, `active:`,
`disabled:`, `checked:`, `first:`, `last:`, `odd:`, `even:`, `placeholder:`, `group-hover:`, `peer-checked:`,
`aria-current:`, `aria-selected:`, `sm: md: lg: xl: 2xl:`, `max-md:`, `motion-reduce:`, `touch:`, `standalone:`, `landscape:`, `!önemli`.

Keyfi değerler / arbitrary values: `w-[320px]`, `bg-[#123456]`, `grid-cols-[1fr_auto]`, `[mask-type:luminance]`.

## iOS renkleri / iOS colors

| Sınıf | Değer (koyu mod) |
|---|---|
| `blue` `green` `indigo` `orange` `pink` `purple` `red` `teal` `yellow` `mint` `cyan` `brown` | iOS sistem renkleri; `-50`…`-950` tonları, `/50` saydamlık |
| `gray-50`…`gray-950` | iOS gri tonları (systemGray…systemGray6) |
| `surface` `surface-2` `surface-3` `surface-4` | `#000` → `#1C1C1E` → `#2C2C2E` → `#3A3A3C` |
| `label` `label-2` `label-3` `label-4` | birincil → dördüncül yazı / primary → quaternary label |
| `separator` `separator-opaque` `fill` `fill-2` `fill-3` `fill-4` | ayırıcı ve dolgu / separators and fills |
| `tint` | vurgu rengi; `tint-orange` gibi bir sınıfla alt ağaçta değişir / accent, overridable per subtree |

Tailwind renk adları en yakın iOS rengine eşlenir / Tailwind names map to the nearest iOS color:
`sky→cyan`, `emerald→green`, `rose→pink`, `violet→indigo`, `slate/zinc/neutral/stone→gray`...

## iOS eklemeleri / iOS additions

| | |
|---|---|
| `text-large-title` `text-title-1..3` `text-headline` `text-body` `text-callout` `text-subheadline` `text-footnote` `text-caption-1..2` | iOS yazı stilleri (boyut + satır + harf aralığı + kalınlık) |
| `p-safe` `pt-safe` `pb-safe` `px-safe` … | güvenli alan boşlukları (çentik, ana ekran çubuğu) / safe-area insets |
| `material-ultrathin` `-thin` `-regular` `-thick` `-chrome` | iOS bulanık malzemeler / blur materials |
| `rounded-ios` `rounded-ios-lg` `rounded-ios-xl` | iOS köşeleri; destekleyen tarayıcıda sürekli eğri (squircle) |
| `ease-ios` `ease-spring` | iOS hareket eğrileri |
| `border-hairline` `divide-y-hairline` | 0.5px ayırıcı |

## Bileşenler / Components

Yalnızca kullanılan bileşenin CSS'i eklenir. *Only the components you use are emitted.*

| Sınıf | |
|---|---|
| `ios-nav` `ios-nav-title` `ios-nav-back` `ios-nav-action` `ios-large-title` | gezinme çubuğu / navigation bar |
| `ios-tabbar` `ios-tab` (`aria-current`) | sekme çubuğu / tab bar |
| `ios-list` `ios-list-header` `ios-list-footer` `ios-cell` `ios-cell-icon` `ios-cell-title` `ios-cell-subtitle` `ios-cell-detail` `ios-chevron` `ios-cell-check` | gruplu liste / inset grouped list |
| `ios-btn` `ios-btn-tinted` `ios-btn-gray` `ios-btn-plain` `ios-btn-destructive` `ios-btn-sm` `ios-btn-lg` `ios-btn-block` | düğmeler / buttons |
| `ios-switch` (`input[type=checkbox]`) | anahtar / switch |
| `ios-segmented` `ios-segment` (`aria-pressed="true"`) | bölümlü kontrol / segmented control |
| `ios-search` `ios-input` `ios-textarea` | arama ve giriş / search and inputs |
| `ios-slider` (`style="--v: 40%"`) `ios-progress` `ios-spinner` | kaydırıcı, ilerleme, gösterge |
| `ios-sheet` `ios-grabber` `ios-backdrop` | alttan açılan sayfa / sheet |
| `ios-alert` `ios-alert-title` `ios-alert-message` `ios-alert-actions` | uyarı / alert |
| `ios-card` `ios-badge` | kart, rozet |

```html
<h2 class="ios-list-header">Bağlantılar</h2>
<div class="ios-list">
  <a class="ios-cell" href="/wifi">
    <span class="ios-cell-icon bg-blue">…</span>
    <span class="ios-cell-title">Wi-Fi</span>
    <span class="ios-cell-detail">Ev</span>
    <span class="ios-chevron"></span>
  </a>
</div>
<p class="ios-list-footer">Açıklama metni.</p>
```

Temel stiller (preflight) tarayıcı yüzeylerini de temalar: seçim rengi, imleç, kaydırma çubuğu,
odak halkası, `accent-color`, `color-scheme: dark`.

## Lisans / License

MIT
