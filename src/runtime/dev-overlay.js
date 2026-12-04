// ---- geliştirme hata katmanı (dev-only, Shadow DOM: sayfanın CSS'i sızmaz)

let hataHost = null;
let hataDinleyici = false;

export function hataKaldir() {
  if (hataHost) { hataHost.remove(); hataHost = null; }
}

export function showError(e) {
  hataKaldir();

  const mesaj = e && (e.message || e) ? String(e.message || e) : 'Bilinmeyen hata';
  const yigin = e && e.stack ? String(e.stack) : '';

  const host = document.createElement('div');
  host.id = '__rib_hata';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
  const sr = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial }
    .katman { position: fixed; inset: 0; display: flex; align-items: flex-start; justify-content: center;
      padding: 4vh 16px; background: rgba(8,4,6,.82); backdrop-filter: blur(8px);
      font: 14px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow: auto; }
    .kutu { width: 100%; max-width: 1080px; background: #1b0d10; color: #ffd9de;
      border: 1px solid #4a1f26; border-radius: 14px; box-shadow: 0 24px 80px rgba(0,0,0,.6); overflow: hidden; }
    .bas { display: flex; align-items: center; gap: 10px; padding: 12px 14px;
      background: #2a1216; border-bottom: 1px solid #4a1f26; }
    .bas strong { color: #ff8f9b; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; }
    .bas .nokta { width: 9px; height: 9px; border-radius: 50%; background: #ff4d5e; box-shadow: 0 0 12px #ff4d5e; }
    .bas .bosluk { flex: 1 }
    .bas button { all: unset; cursor: pointer; color: #ffb3bd; padding: 2px 9px; border-radius: 7px;
      font-size: 15px; line-height: 1; }
    .bas button:hover { background: #4a1f26; color: #fff }
    .govde { padding: 18px 20px 20px }
    .mesaj { margin: 0 0 16px; font-size: 17px; line-height: 1.4; color: #fff; font-weight: 600;
      white-space: pre-wrap; word-break: break-word }
    pre { margin: 0; padding: 14px 16px; background: #120709; border: 1px solid #33161b;
      border-radius: 10px; color: #e7b3bb; font: 12.5px/1.65 inherit; white-space: pre-wrap;
      word-break: break-word; max-height: 52vh; overflow: auto }
    .ipucu { margin-top: 14px; color: #a1737b; font-size: 12px }
    .ipucu kbd { background: #2a1216; border: 1px solid #4a1f26; border-radius: 5px; padding: 1px 5px; color: #ffb3bd }
  `;

  const katman = document.createElement('div'); katman.className = 'katman';
  const kutu = document.createElement('div'); kutu.className = 'kutu';
  const bas = document.createElement('div'); bas.className = 'bas';
  const nokta = document.createElement('span'); nokta.className = 'nokta';
  const baslik = document.createElement('strong'); baslik.textContent = 'Ribbath · hata';
  const bosluk = document.createElement('span'); bosluk.className = 'bosluk';
  const kapat = document.createElement('button');
  kapat.type = 'button'; kapat.textContent = '✕'; kapat.title = 'Kapat (Esc)';
  kapat.setAttribute('aria-label', 'Hatayı kapat');
  kapat.onclick = hataKaldir;
  bas.append(nokta, baslik, bosluk, kapat);

  const govde = document.createElement('div'); govde.className = 'govde';
  const p = document.createElement('p'); p.className = 'mesaj'; p.textContent = mesaj;
  govde.appendChild(p);
  if (yigin) {
    const pre = document.createElement('pre');
    // İlk satır zaten mesaj → yığında tekrar etme
    const satirlar = yigin.split('\n');
    pre.textContent = (satirlar[0].includes(mesaj) ? satirlar.slice(1) : satirlar).join('\n').trim() || yigin;
    govde.appendChild(pre);
  }
  const ipucu = document.createElement('div'); ipucu.className = 'ipucu';
  ipucu.innerHTML = '<kbd>Esc</kbd> ile kapat · dosyayı kaydedince sayfa yenilenir';
  govde.appendChild(ipucu);

  kutu.append(bas, govde);
  katman.appendChild(kutu);
  katman.addEventListener('click', (ev) => { if (ev.target === katman) hataKaldir(); });
  sr.append(style, katman);
  document.body.appendChild(host);
  hataHost = host;

  if (!hataDinleyici) {
    hataDinleyici = true;
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hataKaldir(); });
  }
}
