# Ribbath

Ribbath, web sitesi yapmak için geliştirdiğim açık kaynaklı bir araç. Sayfalarını HTML’e benzeyen `.rib` dosyalarıyla yazıyorsun. Ribbath bu dosyalardan tarayıcının gösterebileceği HTML üretiyor. Örneğin `pages/index.rib` ana sayfaya, `pages/hakkinda.rib` ise `/hakkinda` adresine karşılık geliyor.

[Canlı demo](https://mcd4hell.github.io/ribbath/native/) · [GitHub](https://github.com/mcd4hell/ribbath) · [npm paketi](https://www.npmjs.com/package/ribbath)

## Kurmadan dene

Rust sürümünde `pages/notlar/ilk-yazi.md` dosyasına `# İlk yazım` yazarsan sayfan `/notlar/ilk-yazi` adresinde açılır. CommonMark başlıkları, listeler, bağlantılar ve kod blokları proje yüklenirken HTML’e çevrilir. Statik dışa aktarım ve sitenin düzen şablonu bu sayfalarda da çalışır. npm’deki `ribbath@0.2.0` ise JavaScript CLI’ıdır ve sayfa formatı `.rib`’dir. [Çalışan örneğin kaynağı](native-demo/pages/guide/markdown.md)

[Canlı demoda Etkileşimli Kontroller bölümünü aç](https://mcd4hell.github.io/ribbath/native/ui/#reactivity). **Workers** yanındaki **+** düğmesine bir kez bas. Çalışan sayısı 2’den 3’e, toplam görev sayısı da 8’den 12’ye çıkar. Sayfa yenilenmeden iki sayı güncellenir.

![Ribbath’ın darkrib bileşen demosundan bir ekran görüntüsü](https://raw.githubusercontent.com/mcd4hell/ribbath/main/docs/screens/native-kit-light.png)

## Bir .rib dosyası nasıl sayfaya dönüşür?

Bu satırın bir kısmı hep aynı kalır, bir kısmı gelen veriye göre değişir.

```html
<p>Hello, {user.name}!</p>
```

| Ne zaman? | Ribbath ne yapar? |
| --- | --- |
| Şablon derlenirken | `<p>Hello, ` ve `!</p>` parçalarını hazırlar. Araya `user.name` değerini yazmak için bir talimat koyar. |
| Tarayıcı sayfayı istediğinde | İlk parçayı yazar, gelen verideki ismi bulur ve HTML açısından özel karakterleri güvenli biçimde yazar. Son parçayı ekler. |

İsim **Ada** ise tarayıcının aldığı HTML şudur.

```html
<p>Hello, Ada!</p>
```

![Solda .rib şablonu, sağda derleyicinin oluşturduğu iki sabit HTML parçası ve aradaki ifade talimatı](https://raw.githubusercontent.com/mcd4hell/ribbath/main/docs/screens/rib-render-instructions.svg)

## Bir isteğin kod içinde izlediği yol

Yerel Rust demosunda `/patterns/build?name=Ada` adresini açtığında sonuç sayfasında **Route parameter** alanında `build`, **Project name** alanında `Ada` görürsün. Bu iki değerin nereden geldiğini takip ederek sunucunun nasıl çalıştığını okuyabilirsin.

```mermaid
flowchart TD
    A["GET /patterns/build?name=Ada"] --> B["Hyper sunucusu isteği Ribbath servisine verir"]
    B --> C["pages/patterns/[name].rib eşleşir"]
    C --> D["params.name = build · query.name = Ada"]
    D --> E["Derlenmiş şablon verileri okuyup HTML yazar"]
    E --> F["Tarayıcı sonuç sayfasını gösterir"]
```

Şablonda `{params.name}` adres yolundaki parçayı yazar. `{#if query.name}` ise sorgu alanının varlığına göre hangi HTML’in üretileceğini seçer. Derleyici her koşul dalının talimatlarını ayrı bir listede saklar. Böylece dalın içindeki sabit HTML de önceden birleştirilebilir. Uygulama kendi verisini eklemek isterse Rust tarafında bir *loader* tanımlar. Bu fonksiyon rota ve sorgu parametrelerini alır, şablona ek alanlar döndürür. [Demonun gerçek şablonu](https://github.com/mcd4hell/ribbath/blob/main/native-demo/pages/patterns/%5Bname%5D.rib) · [Rust veri yükleyici örneği](docs/native.md#rust-data-loaders)

## Bir tıklama tarayıcıda ne çalıştırıyor?

Demodaki `workers * batch` hesabı iki sayıya bağlı. Başlangıçta değerler 2 ve 4. Derleyici bu çarpımı küçük bir komut dizisine çevirir. Önce iki değişken okunur, sonra çarpma işlemi uygulanır. İfadenin okuduğu değişkenler ayrıca 32 bitlik bir **bağımlılık maskesinde** tutulur. Her bit, o etkileşimli bölümdeki bir değişkeni temsil eder.

**Workers +** düğmesine bastığında üç şey olur.

1. Düğmenin eylemi `workers = workers + 1` ifadesini çalıştırır. Değer 2’den 3’e çıkar ve eylem değişen değişkenin bitini döndürür.
2. WebAssembly çalışma zamanı, bu biti her ekran bağının bağımlılık maskesiyle karşılaştırır. Yalnızca `batch` okuyan göstergeyi atlar. Hem `workers` hem `batch` okuyan toplamı yeniden hesaplar.
3. Toplamın bağlı olduğu HTML öğesine `12` yazılır. Düğmenin üst sınıra ulaşılıp ulaşılmadığını kontrol eden bağı da aynı değişikliği görür.

Bu tercih dilin sınırında da görünür. Her etkileşimli bölüm en çok 32 yerel tamsayı tutar. Bir işlem taşarsa veya sıfıra bölerse son geçerli değer korunur. İlk değerler, düğme eylemleri ve ekran bağları aynı Rust `Plan` yapısında tanımlanır. Derleyici ile tarayıcı bu yapının sürümlü kodlamasını paylaşır. [Plan ve ifade komutları](rust/rib-state/src/lib.rs) · [Tarayıcıdaki güncelleme döngüsü](rust/rib-browser/src/browser.rs)

## Aynı projeyi nasıl sunabilirsin?

| İhtiyaç | Ribbath’ın yaptığı iş |
| --- | --- |
| Geliştirirken düzenlemeyi görmek | `dev` dosya değişikliklerinde projeyi yeniden derler. Başarılı derleme hazır olduğunda sunucu yeni proje kopyasına geçer. Hatalı düzenleme sırasında son çalışan sürüm istekleri karşılamaya devam eder. |
| İsteğe göre HTML üretmek | `start` projeyi açılışta derler. Her istek kullanacağı proje kopyasının referansını alır ve rota verisiyle sayfayı üretir. |
| GitHub Pages gibi bir yerde barındırmak | `build` sabit rotaları HTML dosyalarına çevirir, herkese açık dosyaları kopyalar ve 404 sayfasını üretir. İstek verisiyle çalışan rotalar ve Rust veri yükleyicileri sunucu gerektirir. |

Geliştirme sunucusunda bu geçiş `Arc<RwLock<Arc<Project>>>` ile yapılır. Bir istek başlarken okuma kilidi yalnızca güncel proje referansını kopyalamak için alınır. HTML üretilirken kilit serbesttir. Yeni derleme devreye girse bile devam eden istek, başladığı sürümle tamamlanır. [Sunucu kodu](rust/rib-web/src/server.rs)

## Depoda hangi parça nerede?

| Parça | Görevi |
| --- | --- |
| [rib-core](rust/rib-core/src/render.rs) | Şablonu ayrıştırır, Pratt ifade derleyicisi, named slots, `{@const}`, `{#await}` streaming sınırları, SWAR 8-bayt HTML kaçışı, CSS kapsamı ve sıfır-JSON AOT Rust kod üreticisi (`rib codegen`) sağlar. |
| [rib-state](rust/rib-state/src/lib.rs) ve [rib-browser](rust/rib-browser/src/lib.rs) | Yerel durum ve eylem modelini tanımlar, tarayıcıda HTML öğelerini günceller. İsteğe bağlı gezinme modülü yeni sayfanın HTML’ini alıp sayfa içeriğini değiştirir. |
| [rib-web](rust/rib-web/src/project.rs) | Doğrudan **Hyper 1.x + `tower_service::Service`** motoru (opsiyonel Axum adaptörü ile), paralel async veri yükleyiciler, Out-of-Order Streaming SSR, CSRF korumalı `POST` action’lar ve statik dışa aktarım. |
| [darkrib](DESIGN.md) | Formlar, düğmeler ve açık/koyu tema gibi ortak arayüz parçalarını sağlar. Canlı demo bunların çalışan örneklerini içerir. |
| [JavaScript araçları](docs/legacy-framework.md) | npm’deki CLI, derleyici ve çalışma zamanı. Genel JavaScript ifadeleri, asenkron şablon blokları ve anahtarlı liste animasyonları bu araçlarda bulunur. |

## Performans nasıl ölçüldü?

Depodaki karşılaştırmada her iki sunucu aynı dinamik ürün başlığını ve beş satırı üretiyor. Test, HTML içeriğini doğruluyor. Her turda sunucuyu yeniden başlatıp 160 istekle ısıtıyor, ardından sekiz eşzamanlı istemciyle 1.200 istek gönderiyor. Beş turun ortanca sonuçları şöyle.

| Sunucu | Saniyede istek | p95 yanıt süresi | Sıkıştırılmamış HTML |
| --- | ---: | ---: | ---: |
| Ribbath Rust | 2.517 | 14,78 ms | 386 bayt |
| Next.js 16.5.0 | 546 | 24,76 ms | 6.223 bayt |

Ölçüm Windows 11 ve Ryzen 5 5600 üzerinde, HTTP sıkıştırması kapalıyken kaydedildi. İki sunucunun gönderdiği veri miktarı farklı. Bu yüzden tablo, bu rotanın uçtan uca HTTP maliyetini gösterir. Derleyicinin tek başına hızını veya tarayıcıdaki tıklama gecikmesini buradan çıkaramayız. [Test kodu, ortam ve ham sonuçlar](bench/README.md)

### Beş turda ne oldu?

![Beş turun istek kapasitesi. Ribbath yaklaşık 1.089–3.106, Next.js 384–576 istek/s aralığında.](https://raw.githubusercontent.com/mcd4hell/ribbath/main/docs/screens/ssr-requestsPerSecond-tr.png)

İlk turda Ribbath saniyede 3.106 istek işlerken ikinci turda 1.089’a düştü. Tek başına ilk turu paylaşmak sonuç hakkında fazla iyimser bir izlenim verirdi. Yukarıdaki tabloda her sistemin beş ölçümü sıralanıp ortadaki değer alındı. Bu iş yükünde iki ortancanın oranı yaklaşık **4,61**. İşlemci yükü veya işletim sistemindeki başka işler turdan tura değişebilir. Kayıtlar ikinci turdaki düşüşün nedenini belirlemeye yetmiyor.

![Aynı beş turun p95 yanıt süreleri. Ribbath 10,64–15,80 ms, Next.js 19,88–36,87 ms aralığında.](https://raw.githubusercontent.com/mcd4hell/ribbath/main/docs/screens/ssr-p95Ms-tr.png)

**p95** hesabını somutlaştıralım. Test bir turdaki 1.200 isteğin sürelerini küçükten büyüğe sıralar ve 1.140’ıncı değeri seçer. Dolayısıyla p95’i 14,78 ms olan turda isteklerin en az %95’i bu sürede tamamlanmıştır. Kalan istekler daha uzun sürebilir. İstek/s ise sekiz istemcinin birlikte kaç yanıt tamamladığını ölçer. Bu yüzden bir grafikteki değerin tersini almak diğer grafiği vermez.

| Tur | Ribbath · istek/s | Next.js · istek/s | Ribbath · p95 | Next.js · p95 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 3.106 | 451 | 10,64 ms | 28,55 ms |
| 2 | 1.089 | 565 | 15,77 ms | 20,30 ms |
| 3 | 1.543 | 576 | 15,80 ms | 19,88 ms |
| 4 | 2.517 | 546 | 14,78 ms | 24,76 ms |
| 5 | 2.605 | 384 | 13,60 ms | 36,87 ms |

### Deneyi kendi makinenle tekrarla

Depo kökünde Rust, Node.js ve npm kurulu olmalı. İlk üç komut iki üretim uygulamasını hazırlar. Son komut sunucuları sırayla açar, ölçer ve kapatır.

```sh
cargo build --locked --release -p rib-web
npm ci --prefix bench/next
npm run build --prefix bench/next
node bench/ssr.mjs
```

Test istemcisi 41 farklı ürün kimliği arasında dolaşır. Zaman tutmaya başlamadan önce örnek yanıtın `<main>` içeriğini beklenen başlık, paragraf ve beş satırla karşılaştırır. İsteklerde sıkıştırmayı kapatır ve yanıt gövdesini son bayta kadar okur. Tek numaralı turlarda önce Ribbath, çift numaralı turlarda önce Next.js çalışır. Böylece sürekli ilk çalıştırılan uygulama olmanın etkisi tek tarafa yüklenmez. Sonuç çıktısında `host` makineyi, `trials` bağımsız ölçümleri, `summary` ortancaları gösterir. [Ölçüm betiği](bench/ssr.mjs) · [Grafikleri üreten ham veriler](bench/results/windows-ssr-islands.json)

## Sunucu yanıtından sonra tarayıcı ne indiriyor?

Bir HTML yanıtının kaç bayt olduğu ile sitenin etkileşime hazır hâle gelmek için indirdiği toplam veri farklı sorulardır. Yukarıdaki 386 baytlık ölçüm dinamik ürün sayfasının sıkıştırılmamış HTML gövdesidir. Aşağıdaki değerler ise Rust sunucusunun gzip ile gönderdiği tarayıcı çalışma zamanı dosyalarına aittir.

| Sayfada kullanılan özellik | Ölçülen çalışma zamanı aktarımı | Tarayıcıda yapılan iş |
| --- | ---: | --- |
| Yalnızca HTML, istemci gezinmesi kapalı | 0 B | Tarayıcı sunucudan gelen belgeyi gösterir. Sayfanın kendi CSS, yazı tipi ve resim dosyaları ayrıca yüklenebilir. |
| Yerel etkileşimli kontroller | 27.221 B | WebAssembly ve onu başlatan kod mevcut HTML öğelerine bağlanır. |
| İstemci tarafı gezinme açık | 50.320 B | Bağlantı takibi, sayfa içeriğini değiştirme ve geçmiş yönetimi de tarayıcıda çalışır. |

Örneğin işçi sayacının ilk değeri HTML’de zaten vardır. Tarayıcı kodu yüklendiğinde sayaç için ikinci bir öğe oluşturmak yerine mevcut öğeyle durum değişkeni arasında bağ kurulur. Tarayıcı testlerinden biri, bir değişken güncellendiğinde onunla ilgisiz metin düğümünün aynı nesne olarak kaldığını denetler. Bu kontrol ekrandaki son metni karşılaştırmaktan daha güçlüdür. Gereksiz yere silinip yeniden yaratılan bir düğüm de aynı metni gösterebilir. [Performans incelemesi](docs/performance-audit.md) · [Tarayıcı testleri](test/native-browser.mjs)

## JavaScript örneğinde bir optimizasyonun iki farklı sonucu

Eski JavaScript demosundaki matematik sayfası açılır açılmaz 256 × 256 boyutunda bir denklem sistemi çözüyor ve bir ifadeyi bir milyon kez değerlendiriyordu. Bu işleri kullanıcının başlattığı bir eyleme taşımak, ilk açılışın hangi hesaplamaları beklediğini değiştirdi. Depoda kayıtlı önce/sonra ölçümünde Edge, soğuk önbellek, 390 × 844 görünüm ve dört kat CPU yavaşlatması kullanıldı.

| Ölçüm | Önce | Sonra |
| --- | ---: | ---: |
| Matematik sayfasında engelleme süresi | 412 ms | 13 ms |
| Matematik sayfasında en büyük içeriğin görünme süresi (LCP) | 152 ms | 200 ms |
| Ana sayfanın toplam aktarımı | 61.897 B | 53.212 B |
| Ana sayfanın HTML dışındaki istekleri | 16 | 12 |

Engelleme süresi, gözlem penceresinde 50 ms’yi aşan ana iş parçacığı görevlerinin eşik üzerindeki kısımlarını toplar. Matematik sayfasında bu değer 399 ms azaldı. Buna karşılık en büyük görünür içerik 48 ms daha geç çizildi. Kullanıcı girdisine yer açmakla büyük içeriği daha erken göstermek farklı mühendislik hedefleri. Bu kayıt JavaScript demosunun iki sürümünü karşılaştırır ve Rust SSR grafiğinden ayrı bir deneydir. [Ölçüm koşulları ve diğer sonuçlar](docs/performance-audit.md)

## Bir değişikliği hangi test yakalar?

| Değişiklik | Çalıştırılacak kontrol | Neyi inceler? |
| --- | --- | --- |
| Rust ayrıştırıcısı, şablon veya sunucu | `cargo test --workspace --locked` | Rust paketlerinin birim ve entegrasyon testlerini çalıştırır. |
| JavaScript derleyicisi, matematik veya darkrib | `npm ci`, ardından `npm test` | Şablon çıktısını, sayısal işlemleri ve kullanılan sınıflardan CSS üretimini denetler. |
| Tarayıcı gezinmesi veya yerel etkileşim | Çalışan demo üzerinde `node test/native-browser.mjs http://127.0.0.1:3100` | Gerçek tarayıcıda düğmelere, sayfa geçmişine, odak yönetimine ve görüntü alanına bakar. |
| Alt dizinde statik yayın | `cargo run --locked -p rib-web -- build native-demo --base /ribbath`, ardından `node test/native-browser.mjs --static` | Dışa aktarılan dosyaları bir alt URL yolundan açıp sayfanın davranışını sınar. |

Tarayıcı kontrolleri Node.js 22 veya üstü ile Chrome ya da Edge gerektirir. Hız testi ve doğruluk testi birbirini tamamlar. Yanlış HTML üreten hızlı bir sunucu performans karşılaştırmasını anlamsızlaştırır. Yalnızca HTML metnini doğrulamak da geçmiş düğmesine basıldığında odağın nereye taşındığını göstermez. [CI iş akışı](.github/workflows/ci.yml)

## Bilgisayarında çalıştır

### Rust demosu

Git ve Rust kuruluysa projeyi indirip demo sunucusunu başlatabilirsin.

```sh
git clone https://github.com/mcd4hell/ribbath.git
cd ribbath
cargo run --locked -p rib-web -- dev native-demo
```

[Yerel demoyu aç](http://127.0.0.1:3100/). `native-demo/pages/index.rib` dosyasındaki bir metni değiştir ve sonucu görmek için sayfayı yenile.

### npm ile JavaScript örneği

npm paketi JavaScript komut satırı aracını ve hazır bir örnek siteyi içerir. Node.js 20 veya üstüyle boş bir klasörde şu komutları çalıştır.

```sh
npm install ribbath
npm exec -- rib new my-site
npm exec -- rib dev my-site
```

[Örnek siteyi aç](http://localhost:3000/). Dağıtıma hazır dosyaları üretmek için `npm exec -- rib build my-site` komutunu çalıştır. Çıktıyı `my-site/dist/` klasöründe bulabilirsin.

## Projeye katkı ver

Framework geliştirmede yeniyim. Ribbath’ı denerken takıldığın bir adım olursa hangi komutu çalıştırdığını ve ne beklediğini yazman çok yardımcı olur. Proje ilgini çekerse GitHub’da yıldız verebilirsin. [Sorun bildir](https://github.com/mcd4hell/ribbath/issues) · [Projeyi GitHub’da aç](https://github.com/mcd4hell/ribbath)

Ribbath, [MIT lisansı](https://github.com/mcd4hell/ribbath/blob/main/LICENSE) ile dağıtılır.
