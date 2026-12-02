# Ribbath

**EN** · A compiled web language and framework with no virtual DOM: Svelte-style compilation plus
Next.js-style file routing and SSR. Ships with **darkrib**, an OLED-dark, iOS-style utility CSS framework
that uses Tailwind's class names.

**English docs:** [README.en.md](README.en.md) · **Türkçe doküman** aşağıda.

![Ribbath ana sayfa](docs/screens/home-desktop.png)

**TR** · Derlenen, sanal DOM kullanmayan web dili ve framework'ü. Svelte'in derleyici yaklaşımıyla
Next.js'in dosya tabanlı yönlendirmesi ve sunucu tarafı render'ı bir arada. Yanında **darkrib** gelir:
Tailwind ile aynı sınıf adlarını kullanan, OLED koyu, iOS tarzı utility CSS framework'ü.

```
npm install
npm run dev            # http://localhost:3000 (ornek/ projesi)
```

Örnek proje (`ornek/`) bir site değil, çalışan bir uygulama: **/pano** sayfası store, türetilmiş değer, anahtarlı liste, `{@const}`, `transition:` ve `use:` aksiyonunu birlikte kullanır; görevler tarayıcıda saklanır. **/ui** sayfası ise İngilizce adlandırılmış bileşen setini (Card, Tabs, Accordion, Sheet, Avatar, Badge, Skeleton, EmptyState) gösterir.
*The example is a real app: `/pano` combines a store, derived values, keyed lists, `{@const}`, `transition:` and a `use:` action, persisted in the browser. `/ui` showcases the English-named component set.*

| Komut / Command | |
|---|---|
| `rib gelistir [klasör]` · `rib dev` | geliştirme sunucusu, canlı yenileme, SSR / dev server |
| `rib derle [klasör]` · `rib build` | üretim derlemesi → `dist/` / production build |
| `rib baslat [klasör]` · `rib start` | üretim sunucusu: `dist/` + SSR + `api/` / production server |
| `rib yeni <klasör>` · `rib new` | örnekten yeni proje / new project from the example |

Örnek build çıktısı / sample build output:

```
[rib] 10 bileşen derlendi, 4 sayfa önceden oluşturuldu: /bilesenler, /blog, /hakkinda, /
[rib] JS küçültüldü: 65.3 KB → 42.7 KB
[rib] çalışma zamanı + yönlendirici: 4.5 KB (gzip)
[rib] darkrib CSS: 5.4 KB (gzip) → /_rib/darkrib.62eac97b.css
```

## Neden hızlı? / Why fast?

- **Sanal DOM yok.** Derleyici her `{ifade}` için hangi değişkenlere bağlı olduğunu bilir. Her durum
  değişkenine bir bit atanır, güncelleme kontrolü `if (kirli & 4)` gibi tek bir işlemdir.
  *No virtual DOM: each state variable gets a bit, and updates touch only dependent nodes.*
- **Statik alt ağaçlar** bir kez ayrıştırılır, sonra `cloneNode` ile kopyalanır.
- **Küçük çalışma zamanı:** çalışma zamanı ile yönlendirici toplamda gzip'li yaklaşık 4.5 KB. Derlemede esbuild ile küçültülür.
- **SSR:** sayfalar sunucuda HTML olarak gelir. Statik sayfalar derlemede önceden HTML'e çevrilir.
- **Ön yükleme:** fare bir linkin üzerine gelince o sayfanın kodu ve verisi indirilmeye başlar.

## Proje yapısı / Project layout

```
rib.config.js         ayarlar: { baslik, aciklama, dil, darkrib: true | { tint, font } }
sayfalar/
  _duzen.rib          tüm sayfaları saran düzen (<slot/>) / layout
  index.rib           /
  blog/index.rib      /blog
  blog/[id].rib       /blog/:id
  docs/[...yol].rib   /docs/*
  404.rib
api/saat.js           /api/saat  (export function GET/POST/...)
genel/                statik dosyalar, kökten sunulur / static files
```

## Dil / Language

```html
<script>
  import { onMount, baslik, olayYayici } from 'ribbath';
  import { sepet } from '../lib/sepet.js';          // store
  import Kart from '../bilesenler/Kart.rib';

  export let ad = 'dünya';        // prop
  let sayi = 0;                   // reaktif durum / reactive state
  $: iki_kati = sayi * 2;         // reaktif tanım / reactive declaration
  const yay = olayYayici();       // bileşen olayı / component events

  onMount(() => console.log('tarayıcıda bağlandı'));
</script>

<h1 class="text-large-title">Merhaba {ad}!</h1>
<button class="ios-btn" on:click={() => { sayi++; yay('artti', sayi); }}>{sayi} × 2 = {iki_kati}</button>
<p>Sepette {$sepet.length} ürün</p>

<style>
  h1 { letter-spacing: -0.02em; }   /* yalnızca bu bileşeni etkiler / scoped */
</style>
```

| Söz dizimi / Syntax | |
|---|---|
| `{ifade}` | metin içinde ifade (otomatik kaçışlanır) / escaped expression |
| `href="/blog/{id}"`, `disabled={x}` | öznitelikte ifade / attribute expression |
| `on:click={fn}`, `on:submit\|preventDefault={fn}` | DOM olayı (`preventDefault`, `stopPropagation`, `self`, `once`, `capture`, `passive`) |
| `<Bilesen on:degisti={(e) => e.detay} />` | bileşen olayı (`olayYayici()`) / component event |
| `bind:value={x}`, `bind:checked={x}`, `bind:this={el}` | iki yönlü bağlama / two-way binding |
| `bind:group={x}` | radio grubu tek değer, checkbox grubu dizi / radio group single value, checkbox group array |
| `use:aksiyon={param}` | Svelte tarzı aksiyon: `fn(node, param) -> { update?, destroy? }`, parametre değişince `update`, yok olunca `destroy` / Svelte-style action |
| `transition:ad={p}`, `in:ad={p}`, `out:ad={p}` | geçiş animasyonu: `fade`, `slide`, `fly`, `scale`, `blur` + özel `fn(el,p)`; `p.duration/delay/easing`, çıkış-animasyonu ile kaldırma / transitions (Web Animations API) |
| `animate:flip` | anahtarlı `{#each}` içinde sıra değişince satırlar FLIP ile kayar / FLIP animation when a keyed list reorders |
| `class:aktif={kosul}`, `class:aktif` | koşullu sınıf / conditional class |
| `{#if a}…{:else if b}…{:else}…{/if}` | koşul / conditional |
| `{#each liste as oge, i}…{:else}…{/each}` | döngü / loop |
| `{#each liste as oge (oge.id)}…{/each}` | **anahtarlı** döngü: DOM düğümleri taşınır / keyed loop |
| `{#await p}…{:then v}…{:catch e}…{/await}` | söz (promise) bekleme / await block |
| `{@html metin}` | ham HTML. **Güvenilmeyen veriyle kullanma (XSS).** / raw HTML, never with untrusted input |
| `{@const ad = ifade}` | bulunduğu blok kapsamında yerel değer; bağımlılık değişince güncellenir / block-scoped local value, recomputed on change |
| `<slot/>` | içerik aktarımı / children |

**Reaktivite kuralı / reactivity rule:** Güncelleme bir atama ile tetiklenir. `liste.push(x)` ekranı güncellemez,
`liste = [...liste, x]` günceller. `nesne.alan = 1` ve `liste[i] = x` da çalışır.
*Updates are triggered by assignment.*

### Store'lar / Stores

```js
// lib/sepet.js
import { yazilabilir, turetilmis } from 'ribbath';     // writable, derived
export const sepet = yazilabilir([]);
export const adet = turetilmis(sepet, (s) => s.length);
```

Bir bileşende `$sepet` yazmak otomatik abone olur. `$sepet = [...]` yazmak `sepet.set(...)` çağırır.
Bileşen yok edilince abonelik kendiliğinden kapanır.
*`$store` auto-subscribes, and assigning to it calls `set`.*

Yönlendirici de bir store verir: `import { konum, git } from 'ribbath/router'` → `$konum.pathname`, `git('/blog')`.

### Sunucu verisi / Server data

```html
<script context="sunucu">
  // Yalnızca sunucuda çalışır, tarayıcıya hiç gönderilmez. / Server only, never shipped.
  import { db } from '../lib/db.js';
  export async function yukle({ params, url }) {
    return db.yazi(params.id);
  }
</script>

<script>
  export let veri;   // yukle() sonucu / loader result
  export let params;
</script>
```

İlk açılışta veri HTML'in içine gömülü gelir. Sayfalar arası geçişte `/_rib/veri/<yol>.json` adresinden çekilir.

### API rotaları / API routes

```js
// api/merhaba.js → /api/merhaba
export async function POST(istek) {
  const govde = await istek.json();
  return { mesaj: `Merhaba ${govde.ad}` };   // nesne → JSON, metin → text, Response → olduğu gibi
}
```

## darkrib

Ayrıntılar: [darkrib/README.md](darkrib/README.md). Kısaca: `rib.config.js` içinde `darkrib: true` yeterli.
Ribbath projedeki sınıfları tarar ve yalnızca kullanılanlar için CSS üretir.
*Set `darkrib: true` and Ribbath generates CSS for the classes you use.*

### Sıvı cam / Liquid Glass

`.liquid` sınıfı, iOS 26 tarzı gerçek cam kırılımı uygular: çalışma zamanı her öğenin ölçüsüne ve köşe yarıçapına göre SVG yer değiştirme haritası üretir, `feDisplacementMap` + renk ayrışması (kromatik aberasyon) ile `backdrop-filter: url(...)` olarak uygular; `ResizeObserver` ile yeniden boyutta güncellenir. `backdrop-filter: url()` desteklenmeyen tarayıcılarda blur/fallback CSS devreye girer. Camın okunması için düzen arkasına `dr-aurora` ortam katmanı eklenir.

Veri nitelikleriyle ayarlanabilir: `data-lg-depth`, `data-lg-strength`, `data-lg-cab`, `data-lg-blur`, `data-lg-saturate`, `data-lg-brightness`. Çalışma zamanı ayrıca `liquid(node, secenek)` eylemini dışa aktarır.

*The `.liquid` class applies a real iOS 26-style refraction: the runtime generates a per-element SVG displacement map and applies it via `backdrop-filter: url(...)` with chromatic aberration, updating on resize. Falls back to blur where `backdrop-filter: url()` is unsupported. Attribution: inspired by [nikdelvin/liquid-glass](https://github.com/nikdelvin/liquid-glass) (MIT).*

```html
<h1 class="ios-large-title">Ayarlar</h1>
<h2 class="ios-list-header">Genel</h2>
<div class="ios-list">
  <label class="ios-cell">
    <span class="ios-cell-icon bg-orange">…</span>
    <span class="ios-cell-title">Bildirimler</span>
    <input type="checkbox" class="ios-switch" bind:checked={acik} />
  </label>
</div>
```

## Çıktılar / Outputs

- `dist/`: tarayıcıya giden her şey. Statik sayfalar HTML'e çevrilmiş olarak burada.
  Herhangi bir statik hostinge yüklenebilir.
  *Everything the browser gets, deployable to any static host.*
- `.rib/sunucu/`: SSR modülleri. `rib baslat` kullanır, tarayıcıya gitmez. *Server modules, never public.*

## Bileşenler / Components

`ornek/bilesenler/` içinde .rib ile yazılmış, bağımlılıksız bileşen seti — **/ui** sayfasında canlı: *a dependency-free component set written in .rib, live at `/ui`*.

| Bileşen / Component | Ne yapar / What it does |
|---|---|
| `Card` | başlık + gövde + ton sınıfı / surface with header, body slot and tone |
| `Tabs` | segment kontrol, `change` olayı / segmented control emitting `change` |
| `Accordion` | tek açık panel, animasyonlu / one open panel, animated |
| `Sheet` | alttan açılan diyalog, Escape ile kapanır / bottom sheet, closes on Escape |
| `Avatar` | görsel ya da baş harfler / image or initials |
| `Badge` | satır içi etiket / inline label |
| `Skeleton` | yükleniyor yer tutucusu / pulsing placeholder |
| `EmptyState` | ortalanmış boş durum + eylem yuvası / centered placeholder with action slot |

![UI kit](docs/screens/ui-desktop.png)

**İngilizce API adları birincil**; Türkçe adlar takma ad olarak kalır: `title`/`baslik`, `browser`/`tarayici`, `createEventDispatcher`/`olayYayici`, `location`/`konum`, `navigate`/`git`. *English API names are primary; Turkish names remain as aliases.*

## Ekran görüntüleri / Screenshots

| Masaüstü / Desktop | Mobil / Mobile |
|---|---|
| ![Pano](docs/screens/board-desktop.png) | ![Mobil](docs/screens/home-mobile.png) |
| ![Bileşenler](docs/screens/components-desktop.png) | ![UI kit mobil](docs/screens/ui-mobile.png) |

`node test/screenshots.mjs` ile yeniden üretilir / regenerate with that script.

## Kimlik / Auth

Örnek uygulamada tam kayıt + giriş sistemi (`ornek/lib/auth.js`, `/giris`, `/kayit`):
kayıt doğrulaması (e-posta biçimi, şifre uzunluğu, çift şifre), giriş (`{ ok, hata }`),
çıkış ve sayfa açılışında oturum geri yükleme (`yukle`). Kayıtlar localStorage'da
şifreli-uygulamaca (demo hash) tutulur.

## Benzer çalışmalar / Prior art

- [nikdelvin/liquid-glass](https://github.com/nikdelvin/liquid-glass) (MIT) — SVG displacement haritası + `backdrop-filter` temelli iOS 26 cam efekti; Ribbath bu yöntemin temelini kullandı.
- [PallavAg/liquid-glass-web-react](https://github.com/PallavAg/liquid-glass-web-react) — Apple tarzı liquid glass (React), cross-browser SVG displacement refraction over live DOM; `backdrop-filter` Chromium sürümünde.
- [LeonardSEO/liquid-glass-react](https://github.com/LeonardSEO/liquid-glass-react) — gerçek Apple cam kenar kırılması, tek SVG `feDisplacementMap`, WebGL yok, ~5 KB.
- [rizzytoday/liquid-glass](https://github.com/rizzytoday/liquid-glass) — optik kırılma: canvas ile displacement haritası, üç RGB geçişi, sıfır bağımlılık.
- [open-glass-ui](https://github.com/moekoelueker/open-glass-ui) — React ve web için açık Liquid Glass UI sistemi, CSS-first malzemeler, sıfır runtime bağımlılığı.

Rubbath’in sıralaması: gerçek kırılma (`feDisplacementMap` + renk ayrışması) + derlenmiş framework + sanal DOM yokluğu. Benzer sistemler mevcut; Ribbath'in ayrı tasarımı derlenmiş `.rib` akışında bu efekti runtime bağımlılığı olmadan sunmak.

## npm paketleri / Bundler

Herhangi bir npm paketi doğrudan bileşen betiğinde kullanılabilir:

```rib
<script>
  import { parse } from 'acorn';
  export function parseKod(k) { return parse(k, { ecmaVersion: 'latest' }); }
</script>
```

`rib derle` ve `rib gelistir`, bare import içeren modülleri **esbuild** ile paketler:
`node_modules` çözümlenir ve çıktı tek dosya ESM olarak küçültülür. Böylece Next.js'teki gibi
`npm install` → `import` akışı çalışır; tarayıcıda import-map gerekmez.

`ribbath` / `ribbath/*` / `/_rib/*` bilerek **external** bırakılır: çalışma zamanı paketlenen
dosyanın içine gömülmez, import-map üzerinden tek bir örneğe çözülür. Böylece store'lar iki
kopya olmaz ve paket boyutu şişmez.

## Ortam değişkenleri / Environment variables

`.env`, `.env.local`, `.env.<mode>`, `.env.<mode>.local` dosyaları (bu sırayla, sonraki öncekini ezer)
`rib gelistir` ve `rib derle` sırasında yüklenir:

```bash
# .env
RIB_SITE_ADI=Ribbath
RIB_SURUM=0.1.0
GIZLI_ANAHTAR=bu-deger-tarayiciya-gitmez
```

```rib
<script>
  const ad = import.meta.env.RIB_SITE_ADI; // derlemede sabitlenir
  const anahtar = process.env.GIZLI_ANAHTAR; // yalnızca sunucu bloklarında
</script>
```

- **Yalnızca `RIB_` önekli** değerler istemciye gömülür; diğerleri sunucuda `process.env`'de kalır.
- `import.meta.env.MODE` / `DEV` / `PROD` otomatik tanımlıdır.
- Değerler derleme anında sabitlenir; `.env` değişince geliştirme sunucusu yeniden derler.

## Geliştirme hata katmanı / Dev error overlay

`rib gelistir` sırasında bir sayfa derlenemezse ya da bileşen çalışırken hata fırlatırsa,
tarayıcıda **Next.js benzeri bir hata katmanı** açılır: mesaj, yığın izi, `Esc` ile kapatma.
Katman Shadow DOM içinde çalışır, sayfanın CSS'iyle çakışmaz ve üretim derlemesinde
(`rib derle` / `rib baslat`) hiç yüklenmez.

*In `rib dev`, a page that fails to compile or throws at runtime shows a Next.js-style
error overlay (message, stack trace, close with `Esc`). It lives in a Shadow DOM so page
CSS cannot leak in, and it is not shipped in `rib build` / `rib start`.*

## Bilinen sınırlar / Known limits

- İlk yüklemede istemci, sunucunun HTML'ini aynı karede yeniden oluşturuyor (titreme olmaz). Gerçek hidrasyon henüz yok.
  *No true hydration yet: the client re-renders the SSR HTML in the same frame.*
- Geliştirmede değişiklik olunca sayfa tamamen yenileniyor (HMR yok). *Full reload in dev, no HMR.*

## Test

```
npm test                                  # derleyici + darkrib
node test/e2e.mjs http://localhost:3000   # tarayıcı testi (Chrome/Edge gerekir)
npm run test:overlay                      # dev hata katmanı (Chrome/Edge gerekir)
```

## Lisans / License

MIT



## Rust altyapısı / Rust infrastructure

Dil çekirdeği ayrıca **native Rust** olarak karşılığa sahip: [`rust/rib-core`](rust/rib-core).
`.rib` şablon ayrıştırıcısı, kaynak bölme ve CSS kapsamlama JS ile **birebir aynı** çıktı üretir
(`node test/rust-cross-check.mjs` → 68 kontrol, 0 fark). Node.js gerektirmeyen hafıza-güvenli
native kütüphane + `rib-core` CLI; ayrıntı ve ölçülen performans notu için
[rust/rib-core/README.md](rust/rib-core/README.md).

