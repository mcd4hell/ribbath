// Kimlik deposu: kayıt + giriş + çıkış. Tarayıcıda localStorage'e kalıcıdır;
// sunucu tarafı bu modülde kimlik tutmaz (demo amaçlı, gerçek backend yok).
import { tarayici, yazilabilir, turetilmis, olayYayici } from 'ribbath';

const ANAHTAR = 'ribbath.auth';

const kullaniciDeposu = yazilabilir(null, null);

export const kullanici = turetilmis(kullaniciDeposu, (u) => u, null);
export const kimlik = turetilmis(kullaniciDeposu, (u) => (u ? u.eposta : null));
export const oturumVar = turetilmis(kullaniciDeposu, (u) => !!u);

export const mesaj = yazilabilir('');

const yay = olayYayici();

// Demo hash (djb2) — gerçek şifre yapımı burada yapılmaz, ama plain text tutmak da olmaz.
const hash = (s) => {
  let h = 5381;
  const metin = String(s || '');
  for (let i = 0; i < metin.length; i++) h = ((h << 5) + h + metin.charCodeAt(i)) >>> 0;
  return 'h' + h.toString(36);
};

function oku() {
  let kayit = { kullanici: null, eslesmeler: [] };
  if (tarayici) {
    try {
      const m = JSON.parse(localStorage.getItem(ANAHTAR) || '{}');
      kayit = { kullanici: m.kullanici || null, eslesmeler: Array.isArray(m.eslesmeler) ? m.eslesmeler : [] };
    } catch {}
  }
  return kayit;
}

function kaydet(k) {
  if (!tarayici) return;
  try { localStorage.setItem(ANAHTAR, JSON.stringify(k)); } catch {}
}

/** Kayıt: { ok, hata } döner. Başarılıysa oturum açılır. */
export function olustur(ad, eposta, sifre) {
  eposta = (eposta || '').trim().toLowerCase();
  ad = (ad || '').trim();
  mesaj.set('');
  if (ad.length < 2) return { ok: false, hata: 'Lütfen adınızı yazın.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(eposta)) return { ok: false, hata: 'Geçerli bir e-posta adresi yazın.' };
  if ((sifre || '').length < 4) return { ok: false, hata: 'Şifre en az 4 karakter olmalı.' };
  const k = oku();
  if (k.eslesmeler.some((e) => e.eposta === eposta)) return { ok: false, hata: 'Bu e-posta adresiyle kayıt var.' };
  const u = { ad, eposta, sifre: hash(sifre), olustur: Date.now() };
  k.eslesmeler = [...k.eslesmeler.filter((e) => e.eposta !== eposta), u];
  kaydet(k);
  kullaniciDeposu.set(u);
  return { ok: true };
}

/** Giriş: { ok, hata } döner. Başarılıysa oturum açılır. */
export function giris(eposta, sifre) {
  eposta = (eposta || '').trim().toLowerCase();
  const k = oku();
  const u = k.eslesmeler.find((e) => e.eposta === eposta);
  if (!u || u.sifre !== hash(sifre)) {
    mesaj.set('E-posta veya şifre hatalı.');
    return { ok: false, hata: 'E-posta veya şifre hatalı.' };
  }
  const kullanici = { ad: u.ad, eposta: u.eposta, sifre: u.sifre, olustur: u.olustur };
  kaydet({ ...k, kullanici });
  kullaniciDeposu.set(kullanici);
  return { ok: true };
}

/** Çıkış: oturumu kapatır. */
export function cikis() {
  kaydet({ ...oku(), kullanici: null });
  kullaniciDeposu.set(null);
}

/** Anlık okuma (test/demo). */
export function simdi() {
  let v = null;
  kullaniciDeposu.subscribe((x) => (v = x))();
  return v;
}

/** Sayfa açılışında localStorage'dan oturumu geri yükle. */
export function yukle() {
  const k = oku();
  if (k.kullanici) kullaniciDeposu.set(k.kullanici);
  return k.kullanici;
}
