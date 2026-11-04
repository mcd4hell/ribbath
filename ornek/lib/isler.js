// Paylaşılan durum: store'lar. Bileşenlerde `$isler`, `$kalan` ile kullanılır.
import { yazilabilir, turetilmis } from 'ribbath';

let sonId = 3;
export const yeniId = () => sonId++;

export const isler = yazilabilir([
  { id: 1, metin: 'Ribbath öğren', bitti: true },
  { id: 2, metin: 'darkrib ile ilk ekranı tasarla', bitti: false },
]);

export const kalan = turetilmis(isler, (liste) => liste.filter((i) => !i.bitti).length);
