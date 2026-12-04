// Bileşen CSS'ini kapsamlar: her seçiciye `.rib-xxxx` sınıfı eklenir.
// `:global(...)` içindeki seçiciler olduğu gibi bırakılır.

function splitTop(str, sep) {
  const out = [];
  let depth = 0, quote = null, escaped = false, buf = '';
  for (const c of str) {
    if (quote) {
      buf += c;
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === '\'') { quote = c; buf += c; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(depth - 1, 0);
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
  let depth = 0, quote = null, escaped = false;
  for (let i = 0; i < comp.length; i++) {
    const c = comp[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === '\'') quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(depth - 1, 0);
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
  let depth = 0, quote = null, escaped = false, buf = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (quote) {
      buf += c;
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === '\'') { quote = c; buf += c; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(depth - 1, 0);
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

function stripComments(css) {
  let out = '';
  for (let i = 0; i < css.length;) {
    const c = css[i];
    if (c === '"' || c === '\'') {
      const quote = c;
      out += c;
      i++;
      let escaped = false;
      while (i < css.length) {
        const next = css[i++];
        out += next;
        if (escaped) escaped = false;
        else if (next === '\\') escaped = true;
        else if (next === quote) break;
      }
    } else if (c === '/' && css[i + 1] === '*') {
      let j = i + 2;
      while (j + 1 < css.length && !(css[j] === '*' && css[j + 1] === '/')) j++;
      i = j + 1 < css.length ? j + 2 : css.length;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function findOutsideQuotes(css, target, from) {
  for (let i = from; i < css.length; i++) {
    const ch = css[i];
    if (ch === '"' || ch === '\'') {
      const quote = ch;
      i++;
      let escaped = false;
      while (i < css.length) {
        const next = css[i++];
        if (escaped) escaped = false;
        else if (next === '\\') escaped = true;
        else if (next === quote) break;
      }
      i--;
      continue;
    }
    if (ch === target) return i;
  }
  return -1;
}

export function scopeCss(css, cls) {
  css = stripComments(css);
  let i = 0;
  function readBalancedBody() {
    let depth = 1, start = i, closed = false;
    while (i < css.length && depth) {
      const ch = css[i];
      if (ch === '"' || ch === '\'') {
        const quote = ch;
        i++;
        let escaped = false;
        while (i < css.length) {
          const next = css[i++];
          if (escaped) escaped = false;
          else if (next === '\\') escaped = true;
          else if (next === quote) break;
        }
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) closed = true;
      }
      i++;
    }
    return css.slice(start, closed ? i - 1 : i);
  }
  function block(untilClose) {
    let out = '';
    while (i < css.length) {
      while (/\s/.test(css[i] || '')) i++;
      if (i >= css.length) break;
      if (css[i] === '}') { i++; if (untilClose) return out; continue; }
      const open = findOutsideQuotes(css, '{', i);
      const semi = findOutsideQuotes(css, ';', i);
      if (open < 0) { out += css.slice(i); i = css.length; break; }
      if (semi >= 0 && semi < open) { out += css.slice(i, semi + 1); i = semi + 1; continue; } // @import vb.
      const prelude = css.slice(i, open).trim();
      i = open + 1;
      if (/^@(media|supports|container|layer)/.test(prelude)) {
        out += `${prelude}{${block(true)}}`;
      } else if (prelude.startsWith('@')) {
        // @keyframes, @font-face: dokunma
        out += `${prelude}{${readBalancedBody()}}`;
      } else {
        const body = readBalancedBody().trim();
        const sels = splitTop(prelude, ',').map((s) => scopeSelector(s, cls)).join(',');
        out += `${sels}{${body}}`;
      }
    }
    return out;
  }
  return block(false);
}
