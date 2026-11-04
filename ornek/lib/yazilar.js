// Gerçek bir projede burası veritabanı ya da CMS olurdu. Yalnızca sunucuda kullanılır.
export const yazilar = [
  {
    id: 'merhaba',
    baslik: 'Merhaba Ribbath',
    tarih: '2026-11-01',
    ozet: 'Derlenen bir web dili neden var?',
    paragraflar: [
      'Ribbath, .rib dosyalarını derleme anında JavaScript\'e çeviren bir web dili ve framework\'üdür. Şablonunu, betiğini ve stilini tek bir dosyada yazarsın.',
      'Sayfalar sayfalar/ klasöründeki dosya adlarından oluşur. Sunucu her sayfayı HTML olarak gönderir, tarayıcı da aynı bileşeni canlandırır.',
    ],
  },
  {
    id: 'neden-hizli',
    baslik: 'Neden bu kadar hızlı?',
    tarih: '2026-11-03',
    ozet: 'Sanal DOM olmadan güncelleme.',
    paragraflar: [
      'Derleyici her ifadenin hangi değişkene bağlı olduğunu önceden bilir. Her değişkene bir bit atanır; güncelleme kontrolü tek bir bit işlemidir.',
      'Bir değişken değişince yalnızca ona bağlı metin düğümü ya da öznitelik güncellenir. Ağaç karşılaştırması yapılmaz, tarayıcıya giden çalışma zamanı birkaç kilobayttır.',
    ],
  },
  {
    id: 'darkrib',
    baslik: 'darkrib ile iOS görünümü',
    tarih: '2026-11-04',
    ozet: 'Tailwind sınıf adları, OLED siyah, iOS bileşenleri.',
    paragraflar: [
      'darkrib, Tailwind ile aynı sınıf adlarını kullanan bir utility CSS framework\'üdür. Fark şu: yalnızca koyu temadır, arka planlar OLED ekranlar için tam siyahtır ve renkler iOS sistem renkleridir.',
      'ios-list, ios-cell, ios-switch, ios-btn gibi sınıflar iOS bileşenlerini hazır getirir. CSS yalnızca projede geçen sınıflar için üretilir.',
    ],
  },
];

export const yaziBul = (id) => yazilar.find((y) => y.id === id);
