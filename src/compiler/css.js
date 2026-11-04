// Bileşen CSS'ini kapsamlar: her seçiciye `.rib-xxxx` sınıfı eklenir.
// `:global(...)` içindeki seçiciler olduğu gibi bırakılır.

function splitTop(str, sep) {
  const out = [];
  let depth = 0, buf = '';
  for (const c of str) {
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (c === sep && depth === 0) { out.push(buf); buf = ''; } else buf += c;
  }
  out.push(buf);
  return out;
}

function scopeCompound(comp, cls) {
  if (!comp) return comp;
  const g = /^:global\(([\s\S]*)\)$/.exec(comp);
  if (g) return g[1];
  // İlk sözde sınıftan (:hover, ::before) önce sınıfı ekle
  let depth = 0;
  for (let i = 0; i < comp.length; i++) {
    const c = comp[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ':' && depth === 0) return comp.slice(0, i) + '.' + cls + comp.slice(i);
  }
  return comp + '.' + cls;
}

function scopeSelector(sel, cls) {
  sel = sel.trim();
  if (!sel) return sel;
  if (/^:global\(/.test(sel) && sel.endsWith(')') && !/\s/.test(sel.replace(/\([^)]*\)/g, ''))) return sel.slice(8, -1);
  // birleştiricilere göre parçala: boşluk, >, +, ~
  const tokens = [];
  let depth = 0, buf = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (depth === 0 && /[\s>+~]/.test(c)) {
      if (buf) tokens.push({ comp: buf }), buf = '';
      let comb = '';
      while (i < sel.length && /[\s>+~]/.test(sel[i])) comb += sel[i++];
      i--;
      tokens.push({ comb: comb.trim() ? ` ${comb.trim()} ` : ' ' });
    } else buf += c;
  }
  if (buf) tokens.push({ comp: buf });
  return tokens.map((t) => (t.comb != null ? t.comb : scopeCompound(t.comp, cls))).join('');
}

export function scopeCss(css, cls) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  function block(untilClose) {
    let out = '';
    while (i < css.length) {
      while (/\s/.test(css[i] || '')) i++;
      if (i >= css.length) break;
      if (css[i] === '}') { i++; if (untilClose) return out; continue; }
      const open = css.indexOf('{', i);
      const semi = css.indexOf(';', i);
      if (open < 0) { out += css.slice(i); i = css.length; break; }
      if (semi >= 0 && semi < open) { out += css.slice(i, semi + 1); i = semi + 1; continue; } // @import vb.
      const prelude = css.slice(i, open).trim();
      i = open + 1;
      if (/^@(media|supports|container|layer)/.test(prelude)) {
        out += `${prelude}{${block(true)}}`;
      } else if (prelude.startsWith('@')) {
        // @keyframes, @font-face: dokunma
        let depth = 1, s = i;
        while (i < css.length && depth) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
        out += `${prelude}{${css.slice(s, i - 1)}}`;
      } else {
        const close = css.indexOf('}', i);
        const body = css.slice(i, close < 0 ? css.length : close).trim();
        i = close < 0 ? css.length : close + 1;
        const sels = splitTop(prelude, ',').map((s) => scopeSelector(s, cls)).join(',');
        out += `${sels}{${body}}`;
      }
    }
    return out;
  }
  return block(false);
}
