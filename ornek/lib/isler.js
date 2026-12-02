// Paylaşılan durum: store'lar. Bileşenlerde `$isler`, `$kalan` ile kullanılır.
import { yazilabilir, turetilmis } from 'ribbath';

let sonId = 3;
export const yeniId = () => sonId++;

export const isler = yazilabilir([
  { id: 1, metin: 'Learn Ribbath', bitti: true },
  { id: 2, metin: 'Design the first screen with darkrib', bitti: false },
]);

export const kalan = turetilmis(isler, (liste) => liste.filter((i) => !i.bitti).length);
