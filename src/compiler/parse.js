// .rib dosyasını <script>, <style> ve şablon parçalarına ayırır,
// şablonu da bir ağaca (AST) dönüştürür.

export class RibHatasi extends Error {
  constructor(mesaj, kaynak, konum, dosya) {
    let satir = 1, sutun = 1;
    if (kaynak != null && konum != null) {
      for (let i = 0; i < konum && i < kaynak.length; i++) {
        if (kaynak[i] === '\n') { satir++; sutun = 1; } else sutun++;
      }
    }
    super(`${dosya ? dosya + ':' : ''}${konum != null ? satir + ':' + sutun + ' ' : ''}${mesaj}`);
    this.name = 'RibHatasi';
    this.satir = satir;
    this.sutun = sutun;
  }
}

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));

/** Üst seviye <script> ve <style> bloklarını ayıklar. */
export function splitSource(src) {
  let script = '', scriptOffset = 0, style = '', serverScript = '', serverOffset = 0;
  let template = src;
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = re.exec(src))) {
    const isServer = /context\s*=\s*["']?sunucu/.test(sm[1] || '');
    const off = sm.index + sm[0].indexOf('>') + 1;
    if (isServer) { serverScript = sm[2]; serverOffset = off; }
    else { script = sm[2]; scriptOffset = off; }
    template = template.slice(0, sm.index) + ' '.repeat(sm[0].length) + template.slice(sm.index + sm[0].length);
  }
  const st = /<style(\s[^>]*)?>([\s\S]*?)<\/style>/i.exec(template);
  if (st) {
    style = st[2];
    template = template.slice(0, st.index) + ' '.repeat(st[0].length) + template.slice(st.index + st[0].length);
  }
  return { script, scriptOffset, style, template, serverScript, serverOffset };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©' };
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function parseTemplate(src, dosya) {
  let i = 0;
  const root = { type: 'Fragment', children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const fail = (msg, at = i) => { throw new RibHatasi(msg, src, at, dosya); };

  function skipString(q) {
    i++;
    while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
    i++;
  }

  // '{' karakterinden hemen sonra çağrılır; eşleşen '}' karakterine kadar okur.
  function readExpr() {
    const start = i;
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '"' || c === "'" || c === '`') { skipString(c); continue; }
      if (c === '{') depth++;
      else if (c === '}') {
        if (depth === 0) { const e = src.slice(start, i); i++; return e; }
        depth--;
      }
      i++;
    }
    fail('Kapanmamış "{" ifadesi', start - 1);
  }

  let text = '';
  const flushText = () => {
    if (text) {
      // Satır sonu içeren boşluklar: derleyici bağlama göre atar ya da tek boşluğa indirir.
      if (/^\s*$/.test(text)) top().children.push({ type: 'Text', data: ' ', ws: true });
      else top().children.push({ type: 'Text', data: decodeEntities(text) });
      text = '';
    }
  };

  function parseAttrValue() {
    const q = src[i];
    if (q === '{') { i++; const at = i; return [{ e: readExpr().trim(), at }]; }
    let raw, rawStart;
    if (q === '"' || q === "'") {
      rawStart = i + 1;
      const end = src.indexOf(q, i + 1);
      if (end < 0) fail('Kapanmamış öznitelik değeri');
      raw = src.slice(i + 1, end);
      i = end + 1;
    } else {
      rawStart = i;
      const m = /^[^\s>]+/.exec(src.slice(i));
      raw = m ? m[0] : '';
      i += raw.length;
      if (raw.endsWith('/') && src[i] === '>') { raw = raw.slice(0, -1); i--; }
    }
    // "metin {ifade} metin" parçalara ayır
    const parts = [];
    let j = 0, buf = '';
    while (j < raw.length) {
      if (raw[j] === '{') {
        let depth = 0, k = j + 1;
        for (; k < raw.length; k++) {
          if (raw[k] === '{') depth++;
          else if (raw[k] === '}') { if (depth === 0) break; depth--; }
        }
        if (k >= raw.length) fail('Öznitelikte kapanmamış "{"', rawStart + j);
        if (buf) parts.push({ s: decodeEntities(buf) }), buf = '';
        parts.push({ e: raw.slice(j + 1, k).trim(), at: rawStart + j + 1 });
        j = k + 1;
      } else buf += raw[j++];
    }
    if (buf || !parts.length) parts.push({ s: decodeEntities(buf) });
    return parts;
  }

  function parseTag() {
    const tagStart = i;
    i++; // <
    const nm = /^[A-Za-z][\w:.-]*/.exec(src.slice(i));
    const name = nm[0];
    i += name.length;
    const attrs = [];
    let selfClose = false;
    for (;;) {
      while (/\s/.test(src[i])) i++;
      if (i >= src.length) fail(`<${name}> etiketi kapanmamış`, tagStart);
      if (src[i] === '/' && src[i + 1] === '>') { selfClose = true; i += 2; break; }
      if (src[i] === '>') { i++; break; }
      const an = /^[^\s=>\/"']+/.exec(src.slice(i));
      if (!an) fail(`<${name}> içinde geçersiz öznitelik`);
      const attrName = an[0];
      i += attrName.length;
      while (/\s/.test(src[i])) i++;
      let value = true;
      if (src[i] === '=') {
        i++;
        while (/\s/.test(src[i])) i++;
        value = parseAttrValue();
      }
      attrs.push({ name: attrName, value });
    }
    let type = 'Element';
    if (name === 'slot') type = 'Slot';
    else if (/^[A-Z]/.test(name) || name.includes('.')) type = 'Component';
    const node = { type, name, attrs, children: [], at: tagStart };
    top().children.push(node);
    if (!selfClose && !(type === 'Element' && VOID.has(name.toLowerCase()))) {
      // <textarea>/<pre> içeriğini ve <script> etiketini ham bırakmıyoruz; basit tutuyoruz.
      stack.push(node);
    }
  }

  while (i < src.length) {
    const c = src[i];
    if (c === '<' && src.startsWith('<!--', i)) {
      flushText();
      const e = src.indexOf('-->', i);
      i = e < 0 ? src.length : e + 3;
    } else if (c === '<' && src[i + 1] === '/') {
      flushText();
      const at = i;
      const e = src.indexOf('>', i);
      if (e < 0) fail('Kapanmamış kapanış etiketi');
      const name = src.slice(i + 2, e).trim();
      i = e + 1;
      const t = top();
      if ((t.type !== 'Element' && t.type !== 'Component' && t.type !== 'Slot') || t.name !== name) {
        fail(`Beklenmeyen </${name}>${t.name ? ` (açık olan: <${t.name}>)` : ''}`, at);
      }
      stack.pop();
    } else if (c === '<' && /[A-Za-z]/.test(src[i + 1] || '')) {
      flushText();
      parseTag();
    } else if (c === '{') {
      flushText();
      const at = i;
      i++;
      const raw = readExpr();
      const body = raw.trim();
      let m;
      if ((m = /^#if\s+([\s\S]+)$/.exec(body))) {
        const node = { type: 'If', branches: [], at };
        const br = { type: 'Branch', cond: m[1].trim(), owner: node, children: [], at: at + 1 + raw.indexOf(m[1]) };
        node.branches.push(br);
        top().children.push(node);
        stack.push(br);
      } else if ((m = /^:else\s+if\s+([\s\S]+)$/.exec(body))) {
        const t = top();
        if (t.type !== 'Branch' || t.owner.type !== 'If' || t.isElse) fail('{:else if} yalnızca {#if} içinde kullanılabilir', at);
        stack.pop();
        const br = { type: 'Branch', cond: m[1].trim(), owner: t.owner, children: [], at: at + 1 + raw.indexOf(m[1]) };
        t.owner.branches.push(br);
        stack.push(br);
      } else if (/^:else$/.test(body)) {
        const t = top();
        if (t.type !== 'Branch' || t.isElse) fail('{:else} yalnızca {#if} veya {#each} içinde kullanılabilir', at);
        stack.pop();
        const br = { type: 'Branch', owner: t.owner, children: [], isElse: true };
        t.owner.else = br;
        stack.push(br);
      } else if (/^\/if$/.test(body)) {
        const t = top();
        if (t.type !== 'Branch' || t.owner.type !== 'If') fail('Eşleşmeyen {/if}', at);
        stack.pop();
      } else if ((m = /^#each\s+([\s\S]+)\s+as\s+([\s\S]+?)$/.exec(body))) {
        // anahtar: {#each liste as oge, i (oge.id)}
        let rest = m[2].trim(), key = null;
        if (rest.endsWith(')')) {
          let depth = 0, k = rest.length - 1;
          for (; k >= 0; k--) {
            if (rest[k] === ')') depth++;
            else if (rest[k] === '(') { depth--; if (depth === 0) break; }
          }
          const before = rest.slice(0, k).trim();
          if (k > 0 && before && !/[,(]$/.test(before)) { key = rest.slice(k + 1, -1).trim(); rest = before; }
        }
        const pm = /^([\s\S]*?)(?:\s*,\s*([\p{L}_$][\p{L}\p{N}_$]*))?$/u.exec(rest);
        const node = { type: 'Each', expr: m[1].trim(), pattern: pm[1].trim(), index: pm[2] || null, key, at: at + 1 + raw.indexOf(m[1]) };
        const br = { type: 'Branch', owner: node, children: [] };
        node.body = br;
        top().children.push(node);
        stack.push(br);
      } else if (/^\/each$/.test(body)) {
        const t = top();
        if (t.type !== 'Branch' || t.owner.type !== 'Each') fail('Eşleşmeyen {/each}', at);
        stack.pop();
      } else if ((m = /^#await\s+([\s\S]+?)(?:\s+then(?:\s+([\s\S]+))?)?$/.exec(body))) {
        // {#await p}…{:then v}…{:catch e}…{/await}  ya da  {#await p then v}…{/await}
        const node = { type: 'Await', expr: m[1].trim(), at: at + 1 + raw.indexOf(m[1]), pending: null, then: null, catch: null };
        const br = { type: 'Branch', owner: node, children: [], kind: 'pending' };
        if (/\sthen(\s|$)/.test(body)) { br.kind = 'then'; br.value = (m[2] || '').trim() || null; node.then = br; }
        else node.pending = br;
        top().children.push(node);
        stack.push(br);
      } else if ((m = /^:(then|catch)(?:\s+([\s\S]+))?$/.exec(body))) {
        const t = top();
        if (t.type !== 'Branch' || t.owner.type !== 'Await') fail(`{:${m[1]}} yalnızca {#await} içinde kullanılabilir`, at);
        stack.pop();
        const br = { type: 'Branch', owner: t.owner, children: [], kind: m[1], value: (m[2] || '').trim() || null };
        t.owner[m[1]] = br;
        stack.push(br);
      } else if (/^\/await$/.test(body)) {
        const t = top();
        if (t.type !== 'Branch' || t.owner.type !== 'Await') fail('Eşleşmeyen {/await}', at);
        stack.pop();
      } else if ((m = /^@const\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*=\s*([\s\S]+)$/u.exec(body))) {
        top().children.push({ type: 'Const', name: m[1], expr: m[2].trim(), at: at + 1 + raw.indexOf(m[1]) });
      } else if ((m = /^@html\s+([\s\S]+)$/.exec(body))) {
        top().children.push({ type: 'Html', expr: m[1].trim(), at: at + 1 + raw.indexOf(m[1]) });
      } else if (/^[#:/@]/.test(body)) {
        fail(`Bilinmeyen blok: {${body}}`, at);
      } else {
        top().children.push({ type: 'Expr', expr: body, at: at + 1 + raw.indexOf(body) });
      }
    } else {
      text += c;
      i++;
    }
  }
  flushText();
  if (stack.length > 1) {
    const t = top();
    const what = t.type === 'Branch' ? `{#${t.owner.type.toLowerCase()}}` : `<${t.name}>`;
    fail(`${what} kapatılmamış`, t.at ?? t.owner?.at);
  }
  return root;
}
