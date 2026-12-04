#!/usr/bin/env node
import { gelistir, derle, baslat, yeni } from '../src/server/komutlar.js';

const [cmd = 'yardim', dir = '.', ...rest] = process.argv.slice(2);
const portArg = rest.find((a) => a.startsWith('--port='));
const port = portArg ? Number(portArg.slice(7)) : 3000;
const tabanArg = rest.find((a) => a.startsWith('--taban='));
const opts = tabanArg ? { taban: tabanArg.slice(8) } : {};

const komutlar = {
  gelistir: () => gelistir(dir, port, opts),
  dev: () => gelistir(dir, port, opts),
  derle: () => derle(dir, opts),
  build: () => derle(dir, opts),
  baslat: () => baslat(dir, port, opts),
  start: () => baslat(dir, port, opts),
  yeni: () => yeni(dir === '.' ? 'benim-sitem' : dir),
  new: () => yeni(dir === '.' ? 'benim-sitem' : dir),
};

if (!komutlar[cmd]) {
  console.log(`Ribbath — derlenen, sanal DOM'suz web dili

Kullanım:
  rib yeni <klasör>          yeni proje oluştur
  rib gelistir [klasör]      geliştirme sunucusu (canlı yenileme, SSR)
  rib derle [klasör]         üretim derlemesi → dist/
  rib baslat [klasör]        üretim sunucusu (dist/ + SSR + api/)

Seçenekler:
  --port=3000                sunucu portu
  --taban=/ribbath           URL tabanı (GitHub Pages alt dizini gibi)`);
  process.exit(cmd === 'yardim' || cmd === 'help' ? 0 : 1);
}

Promise.resolve(komutlar[cmd]()).catch((e) => {
  console.error('\x1b[31m' + (e.message || e) + '\x1b[0m');
  process.exit(1);
});
