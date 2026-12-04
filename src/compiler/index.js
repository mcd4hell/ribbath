// Ribbath derleyicisi: .rib -> sanal DOM'suz, doğrudan DOM güncelleyen JS modülü.
//
// Reaktivite derleme anında çözülür: her üst seviye `let` değişkenine bir bit atanır,
// atamalar `$$i(bit, ...)` ile sarmalanır ve şablondaki her bağlama yalnızca
// bağımlı olduğu bitler kirlendiğinde güncellenir.
import { splitSource, parseTemplate, RibHatasi } from './parse.js';
import { parseProgram, parseExpression, freeIdentifiers, mutationInserts, applyInserts, patternNames } from './js.js';
import { scopeCss } from './css.js';

export { RibHatasi };

/** Sayfa bir sunucu veri yükleyicisi (<script context="sunucu">) içeriyor mu? */
export const hasServerScript = (source) => !!splitSource(source).serverScript.trim();

const q = (s) => JSON.stringify(s);
const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const BLOCK = /^(address|article|aside|blockquote|body|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul|option|select|title|meta|link|br|canvas|svg|g)$/i;
const PROPS = new Set(['value', 'checked', 'selected', 'muted', 'indeterminate']);
const MODS = { preventDefault: 1, stopPropagation: 2, self: 4, once: 8, capture: 16, passive: 32 };

const HELPERS = ['$$component', '$$el', '$$tx', '$$cm', '$$ins', '$$rm', '$$st', '$$s', '$$attr', '$$prop', '$$on', '$$tpl', '$$if', '$$each', '$$eachK', '$$await', '$$mount', '$$slot', '$$html', '$$ne', '$$cls', '$$num', '$$sub', '$$ss', '$$act', '$$trans', '$$move', '$$yol'];
const SSR_HELPERS = ['$$ssrComponent', '$$esc', '$$escAttr', '$$ssrAttr', '$$ssrCls', '$$ne', '$$s', '$$sub', '$$yol'];

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const cleanMsg = (e) => String(e.message).replace(/\s*\(\d+:\d+\)$/, '');

const isBlockNode = (n) => !n || ['If', 'Each', 'Await', 'Slot', 'Component'].includes(n.type) || (n.type === 'Element' && BLOCK.test(n.name));
function cleanWs(children) {
  return children.filter((n, i) => !(n.ws && (isBlockNode(children[i - 1]) || isBlockNode(children[i + 1]))));
}

/**
 * @param {string} source .rib kaynak kodu
 * @param {object} o
 * @param {string} [o.filename]
 * @param {'dom'|'ssr'} [o.generate] istemci (dom) ya da sunucu (ssr) çıktısı
 * @param {(spec: string) => string} [o.resolveImport] import yollarını yeniden yazar
 * @param {string} [o.taban] URL tabanı (basePath); kök-göreli href/src yollarını önekler
 */
export function compile(source, { filename = 'Bilesen.rib', generate = 'dom', resolveImport = (s) => s, taban = '' } = {}) {
  const ssr = generate === 'ssr';
  // --- taban (basePath): kök-göreli URL'leri önekle ("/mat" -> "/ribbath/mat")
  const TABAN = String(taban || '').replace(/\/+$/, '');
  const YOL_ATTR = new Set(['href', 'src', 'action', 'poster']);
  const tabanla = (s) => {
    if (!TABAN || typeof s !== 'string' || !s.startsWith('/') || s.startsWith('//')) return s;
    if (s === TABAN || s.startsWith(TABAN + '/')) return s;
    return TABAN + s;
  };
  /** Dinamik (ifadeli) yol özniteliği: çalışma zamanında önekler. */
  const yolJs = (name, js) => (TABAN && YOL_ATTR.has(name) ? `$$yol(${js})` : js);
  const fail = (msg, pos) => { throw new RibHatasi(msg, source, pos, filename); };
  const { script, scriptOffset, style, template, serverScript, serverOffset } = splitSource(source);

  // ---------------------------------------------------------------- betik
  let ast;
  try { ast = parseProgram(script); } catch (e) { fail('Betik sözdizimi hatası: ' + cleanMsg(e), scriptOffset + (e.pos ?? 0)); }

  const state = new Map(); // isim -> bit maskesi
  const addState = (n) => { if (!state.has(n)) state.set(n, 1 << Math.min(state.size, 30)); };
  const declared = new Set();
  const props = [];
  const reactive = [];
  const implicit = [];

  for (const st of ast.body) {
    let decl = st;
    if (st.type === 'ExportNamedDeclaration' && st.declaration) {
      decl = st.declaration;
      if (decl.type === 'VariableDeclaration' && decl.kind !== 'const') for (const d of decl.declarations) props.push(...patternNames(d.id));
    }
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) for (const n of patternNames(d.id)) { declared.add(n); if (decl.kind !== 'const') addState(n); }
    } else if ((decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') && decl.id) declared.add(decl.id.name);
    else if (decl.type === 'ImportDeclaration') for (const s of decl.specifiers) declared.add(s.local.name);
  }
  for (const st of ast.body) {
    if (st.type !== 'LabeledStatement' || st.label.name !== '$') continue;
    const b = st.body;
    let targets = [];
    if (b.type === 'ExpressionStatement' && b.expression.type === 'AssignmentExpression' && b.expression.left.type !== 'MemberExpression') {
      targets = patternNames(b.expression.left);
    }
    for (const t of targets) { if (!declared.has(t)) { declared.add(t); implicit.push(t); } addState(t); }
    reactive.push({ st, targets });
  }

  // Store'lar: `$sayac` -> sayac store'una otomatik abonelik
  const stores = new Map(); // '$sayac' -> 'sayac'
  for (const m of (script + '\n' + template).matchAll(/(?<![\p{L}\p{N}_$.])\$([\p{L}_][\p{L}\p{N}_]*)/gu)) {
    if (declared.has(m[1]) && !stores.has('$' + m[1])) { stores.set('$' + m[1], m[1]); addState('$' + m[1]); }
  }
  const storeWrap = (roots) => {
    const r = roots.find((x) => stores.has(x));
    return r ? [`$$ss(${stores.get(r)}, (`, `, ${r}))`] : null;
  };
  const subscribe = (sv, name) => (ssr ? `$$sub(${name}, ($$v) => (${sv} = $$v))();\n` : `$$c.x.push($$sub(${name}, ($$v) => $$i(${state.get(sv)}, ${sv} = $$v)));\n`);
  const storeDeclaredIn = (st) => {
    const d = st.type === 'ExportNamedDeclaration' ? st.declaration : st;
    if (!d) return [];
    if (d.type === 'VariableDeclaration') return d.declarations.flatMap((x) => patternNames(x.id));
    if (d.type === 'ImportDeclaration') return d.specifiers.map((s) => s.local.name);
    if (d.id) return [d.id.name];
    return [];
  };

  const stateMask = (n) => state.get(n) || 0;
  const inserts = ssr ? [] : mutationInserts(ast, stateMask, [], stores.size ? storeWrap : null);
  const slice = (s, e) => applyInserts(script, inserts, s, e);

  const imports = [];
  let body = stores.size ? `let ${[...stores.keys()].join(', ')};\n` : '';
  const reactiveSet = new Set(reactive.map((r) => r.st));
  for (const st of ast.body) {
    // tanımlandığı satırdan hemen sonra abone ol
    const subs = stores.size ? storeDeclaredIn(st).filter((n) => stores.has('$' + n)).map((n) => subscribe('$' + n, n)).join('') : '';
    if (st.type === 'ImportDeclaration') {
      const spec = resolveImport(st.source.value);
      imports.push(script.slice(st.start, st.source.start) + q(spec) + script.slice(st.source.end, st.end));
      body += subs;
    } else if (reactiveSet.has(st)) {
      continue;
    } else if (st.type === 'ExportNamedDeclaration') {
      if (!st.declaration) fail('Bileşenlerde yalnızca `export let` ve `export function` kullanılabilir', scriptOffset + st.start);
      if (st.declaration.type === 'VariableDeclaration') {
        // Props ile ezilebilecek isimler → `const` atanamaz, `let` olarak yazılır.
        const adlar = [];
        for (const d of st.declaration.declarations) for (const n of patternNames(d.id)) adlar.push(n);
        let decl = slice(st.declaration.start, st.declaration.end);
        if (adlar.length && st.declaration.kind === 'const') decl = decl.replace(/^const\s+/, 'let ');
        body += decl + '\n';
        for (const n of adlar) body += `if (${q(n)} in $$props) ${n} = $$props[${q(n)}];\n`;
        body += subs;
      } else {
        body += slice(st.declaration.start, st.declaration.end) + '\n' + subs;
      }
    } else if (st.type === 'ExportDefaultDeclaration' || st.type === 'ExportAllDeclaration') {
      fail('Bileşenler `export default` kullanamaz; bileşenin kendisi varsayılan dışa aktarımdır', scriptOffset + st.start);
    } else {
      body += slice(st.start, st.end) + '\n' + subs;
    }
  }

  let reactiveCode = '';
  if (reactive.length) {
    const parts = reactive.map(({ st, targets }) => {
      const b = st.body;
      const deps = targets.length ? freeIdentifiers(b.expression.right) : freeIdentifiers(b);
      let mask = 0;
      for (const n of deps) mask |= stateMask(n);
      const code = slice(b.start, b.end);
      if (ssr) return code;
      return `if (${mask ? `$$d & ${mask}` : '$$d === -1'}) { ${code}\n$$d |= $$c.t(); }`;
    });
    reactiveCode = ssr ? parts.join('\n') : `$$c.r = ($$d) => {\n${parts.join('\n')}\nreturn $$d;\n};`;
  }

  let propsCode = '';
  if (props.length && !ssr) {
    propsCode = `$$c.p = ($$n) => {${props.map((n) => `if (${q(n)} in $$n && $$ne(${n}, $$n[${q(n)}])) $$i(${stateMask(n)}, ${n} = $$n[${q(n)}]);`).join(' ')}};`;
  }

  // ---------------------------------------------------------------- CSS
  const cls = style.trim() ? 'rib-' + hash(filename + style) : '';
  const css = cls ? scopeCss(style, cls) : '';

  // ---------------------------------------------------------------- şablon
  const tree = parseTemplate(template, filename);
  const resolveName = (n, aliases) => (aliases.has(n) ? aliases.get(n) : stateMask(n));

  function expr(code, at, aliases) {
    let node;
    try { node = parseExpression(code); } catch (e) { fail('İfade hatası: ' + cleanMsg(e), at + (e.pos ?? 0)); }
    let mask = 0;
    for (const n of freeIdentifiers(node)) mask |= resolveName(n, aliases);
    const ins = ssr ? [] : mutationInserts(node, (n) => resolveName(n, aliases), [], stores.size ? storeWrap : null);
    return { code: ins.length ? applyInserts(code, ins) : code, mask };
  }

  // Öznitelik değeri -> { js, mask, str (statikse) , bool }
  function attrValue(value, aliases) {
    if (value === true) return { bool: true, str: '', mask: 0 };
    if (value.every((p) => p.s !== undefined)) return { str: value.map((p) => p.s).join(''), mask: 0 };
    let mask = 0;
    const parts = value.map((p) => {
      if (p.s !== undefined) return q(p.s);
      const e = expr(p.e, p.at, aliases);
      mask |= e.mask;
      return value.length === 1 ? `(${e.code})` : `$$s(${e.code})`;
    });
    return { js: parts.join(' + '), mask };
  }

  const isStatic = (n) => {
    if (n.type === 'Text') return true;
    if (n.type !== 'Element') return false;
    for (const a of n.attrs) {
      if (/^(on|bind|class|use|transition|in|out|animate):/.test(a.name)) return false;
      if (a.value !== true && a.value.some((p) => p.e !== undefined)) return false;
    }
    return n.children.every(isStatic);
  };

  function staticHtml(n) {
    if (n.type === 'Text') return escHtml(n.data);
    let attrs = '';
    let hasClass = false;
    for (const a of n.attrs) {
      let v = a.value === true ? '' : a.value.map((p) => p.s).join('');
      if (YOL_ATTR.has(a.name)) v = tabanla(v);
      if (a.name === 'class') { hasClass = true; if (cls) v = v ? v + ' ' + cls : cls; }
      attrs += a.value === true && a.name !== 'class' ? ` ${a.name}` : ` ${a.name}="${escAttr(v)}"`;
    }
    if (cls && !hasClass) attrs += ` class="${cls}"`;
    if (VOID.has(n.name.toLowerCase())) return `<${n.name}${attrs}>`;
    return `<${n.name}${attrs}>${cleanWs(n.children).map(staticHtml).join('')}</${n.name}>`;
  }

  let uid = 0;
  const nid = (p) => `$$${p}${uid++}`;
  const hoisted = [];

  if (ssr) return compileSsr();

  // ---------------------------------------------------------------- DOM kod üretimi
  function genFragment(children, aliases, each) {
    const c = [], u = [], d = [];
    if (each) {
      c.push(`let ${each.pattern} = $$v;${each.index ? ` let ${each.index} = $$k;` : ''}`);
      if (each.mask) u.push(`if ($$d & ${each.mask}) { (${each.pattern} = $$v);${each.index ? ` ${each.index} = $$k;` : ''} }`);
    }
    genChildren(children, null, aliases, { c, u, d }, false, each?.keyed);
    return `function ($$t, $$a${each ? ', $$v, $$k' : ''}) {\n${c.join('\n')}\nreturn {\nu($$d${each ? ', $$v, $$k' : ''}) {\n${u.join('\n')}\n},\nd() {\n${d.join('\n')}\n}\n};\n}`;
  }

  function genChildren(rawChildren, parent, aliases, out, svg, keyed = false) {
    const children = cleanWs(rawChildren);
    const target = parent || '$$t';
    const append = (v, dispose) => {
      if (parent) out.c.push(`${parent}.appendChild(${v});`);
      else out.c.push(`$$ins($$t, ${v}, $$a);`);
      if (dispose || !parent) out.d.push(dispose || `$$rm(${v});`);
    };
    const anchor = () => { const a = nid('a'); out.c.push(`const ${a} = $$cm();`); append(a); return a; };

    for (let k = 0; k < children.length; k++) {
      const n = children[k];
      if (n.type === 'Text' || n.type === 'Expr') {
        const run = [];
        while (k < children.length && (children[k].type === 'Text' || children[k].type === 'Expr')) run.push(children[k++]);
        k--;
        const t = nid('t');
        if (run.every((r) => r.type === 'Text')) {
          out.c.push(`const ${t} = $$tx(${q(run.map((r) => r.data).join(''))});`);
        } else {
          let mask = 0;
          const js = run.map((r) => {
            if (r.type === 'Text') return q(r.data);
            const e = expr(r.expr, r.at, aliases);
            mask |= e.mask;
            return `$$s(${e.code})`;
          }).join(' + ');
          out.c.push(`const ${t} = $$tx(${js});`);
          if (mask) out.u.push(`if ($$d & ${mask}) $$st(${t}, ${js});`);
        }
        append(t);
      } else if (n.type === 'Element') {
        genElement(n, aliases, out, svg, append, keyed);
      } else if (n.type === 'Component') {
        const a = anchor();
        const entries = [], dyn = [];
        let mask = 0;
        for (const at of n.attrs) {
          const ev = /^on:([\w-]+)$/.exec(at.name);
          if (ev) {
            // bileşen olayı: olayYayici() ile gönderilir
            const ve = at.value !== true && at.value.length === 1 && at.value[0].e !== undefined ? at.value[0] : null;
            if (!ve) fail(`on:${ev[1]} bir fonksiyon bekliyor`, n.at);
            entries.push(`${q('$$on:' + ev[1])}: ${expr(ve.e, ve.at, aliases).code}`);
            continue;
          }
          if (/^(on|bind|class|use|animate):/.test(at.name)) fail(`Bileşenlerde "${at.name}" desteklenmiyor; değeri prop olarak geçin`, n.at);
          const v = attrValue(at.value, aliases);
          const js = v.js ?? (v.bool ? 'true' : q(v.str));
          entries.push(`${q(at.name)}: ${js}`);
          if (v.mask) { dyn.push(`${q(at.name)}: ${js}`); mask |= v.mask; }
        }
        if (cleanWs(n.children).length) {
          const s = nid('s');
          out.c.push(`const ${s} = { m: ${genFragment(n.children, aliases)}, i: null };`);
          entries.push(`$$slot: ${s}`);
          out.u.push(`if (${s}.i) ${s}.i.u($$d);`);
        }
        const cv = nid('c');
        out.c.push(`const ${cv} = $$mount(${n.name}, ${target}, ${a}, { ${entries.join(', ')} });`);
        if (dyn.length) out.u.push(`if ($$d & ${mask}) ${cv}.$set({ ${dyn.join(', ')} });`);
        out.d.push(`${cv}.$destroy();`);
      } else if (n.type === 'Const') {
        // {@const ad = ifade} — bulunduğu blok kapsamında yerel değer
        const e = expr(n.expr, n.at, aliases);
        out.c.push(`let ${n.name} = ${e.code};`);
        if (e.mask) out.u.push(`if ($$d & ${e.mask}) ${n.name} = ${e.code};`);
        aliases = new Map(aliases);
        aliases.set(n.name, e.mask);
      } else if (n.type === 'If') {
        const a = anchor();
        let mask = 0;
        const sel = n.branches.map((b, i) => { const e = expr(b.cond, b.at, aliases); mask |= e.mask; return `(${e.code}) ? ${i} : `; }).join('') + (n.else ? n.branches.length : -1);
        const facs = n.branches.map((b) => genFragment(b.children, aliases));
        if (n.else) facs.push(genFragment(n.else.children, aliases));
        const b = nid('b');
        out.c.push(`const ${b} = $$if(${target}, ${a}, () => ${sel}, [${facs.join(',\n')}], ${mask});`);
        out.u.push(`${b}.u($$d);`);
        out.d.push(`${b}.d();`);
      } else if (n.type === 'Each') {
        const a = anchor();
        const list = expr(n.expr, n.at, aliases);
        let pat;
        try { pat = parseExpression(`(${n.pattern}) => 0`).params[0]; } catch (e) { fail(`{#each} içinde geçersiz değişken deseni: ${n.pattern}`, n.at); }
        const inner = new Map(aliases);
        for (const nm of patternNames(pat)) inner.set(nm, list.mask);
        if (n.index) inner.set(n.index, list.mask);
        const fac = genFragment(n.body.children, inner, { pattern: n.pattern, index: n.index, mask: list.mask, keyed: !!n.key });
        const els = n.else ? genFragment(n.else.children, aliases) : 'null';
        const b = nid('b');
        if (n.key) {
          const key = expr(n.key, n.at, inner);
          // animate: → anahtarlı listede FLIP (yalnızca sıra/konum değişince)
          const flip = n.body.children.some((c) => c.attrs && c.attrs.some((at) => at.name.startsWith('animate:')));
          out.c.push(`const ${b} = $$eachK(${target}, ${a}, () => (${list.code}), ${fac}, ${list.mask}, ${els}, (${n.pattern}, ${n.index || '$$k'}) => (${key.code})${flip ? ', true' : ''});`);
        } else {
          out.c.push(`const ${b} = $$each(${target}, ${a}, () => (${list.code}), ${fac}, ${list.mask}, ${els});`);
        }
        out.u.push(`${b}.u($$d);`);
        out.d.push(`${b}.d();`);
      } else if (n.type === 'Await') {
        const a = anchor();
        const p = expr(n.expr, n.at, aliases);
        const branch = (br) => {
          if (!br) return 'null';
          if (!br.value) return genFragment(br.children, aliases);
          let pat;
          try { pat = parseExpression(`(${br.value}) => 0`).params[0]; } catch { fail(`{:${br.kind}} içinde geçersiz değişken: ${br.value}`, n.at); }
          const inner = new Map(aliases);
          for (const nm of patternNames(pat)) inner.set(nm, p.mask);
          return genFragment(br.children, inner, { pattern: br.value, index: null, mask: 0 });
        };
        const b = nid('b');
        out.c.push(`const ${b} = $$await(${target}, ${a}, () => (${p.code}), ${branch(n.pending)}, ${branch(n.then)}, ${branch(n.catch)}, ${p.mask});`);
        out.u.push(`${b}.u($$d);`);
        out.d.push(`${b}.d();`);
      } else if (n.type === 'Slot') {
        const a = anchor();
        const s = nid('s');
        out.c.push(`const ${s} = $$slot(${target}, ${a}, $$props.$$slot);`);
        out.d.push(`${s}.d();`);
      } else if (n.type === 'Html') {
        const a = anchor();
        const e = expr(n.expr, n.at, aliases);
        const h = nid('h');
        out.c.push(`const ${h} = $$html(${target}, ${a}, (${e.code}));`);
        if (e.mask) out.u.push(`if ($$d & ${e.mask}) ${h}.u((${e.code}));`);
        out.d.push(`${h}.d();`);
      }
    }
  }

  function genElement(n, aliases, out, svgParent, append, keyed) {
    const svg = svgParent || n.name === 'svg';
    if (isStatic(n)) {
      const tpl = nid('T');
      hoisted.push(`const ${tpl} = $$tpl(${q(staticHtml(n))}${svgParent ? ', 1' : ''});`);
      const v = nid('e');
      out.c.push(`const ${v} = ${tpl}();`);
      append(v);
      return;
    }
    const v = nid('e');
    const { c, u } = out;
    const exits = n.attrs.some((a) => /^(transition|out):/.test(a.name));
    const d = exits ? [] : out.d;
    c.push(`const ${v} = $$el(${q(n.name)}${svg ? ', 1' : ''});`);
    const late = []; // çocuklardan sonra (select value)
    const isSelect = n.name === 'select';
    let classAttr = null;
    const toggles = [];
    const typeAttr = n.attrs.find((a) => a.name === 'type' && a.value !== true && a.value.every((p) => p.s !== undefined));
    const inputType = typeAttr ? typeAttr.value.map((p) => p.s).join('') : '';

    for (const at of n.attrs) {
      const m = /^(on|bind|class|use|transition|in|out|animate):(.+)$/.exec(at.name);
      if (!m) {
        if (at.name === 'class') { classAttr = at; continue; }
        const val = attrValue(at.value, aliases);
        if (val.js == null) {
          c.push(`${v}.setAttribute(${q(at.name)}, ${q(YOL_ATTR.has(at.name) ? tabanla(val.str) : val.str)});`);
        } else {
          const isProp = PROPS.has(at.name) && !svg;
          const set = isProp ? `$$prop(${v}, ${q(at.name)}, ${at.name === 'value' ? `$$s(${val.js})` : val.js})` : `$$attr(${v}, ${q(at.name)}, ${yolJs(at.name, val.js)})`;
          (isSelect && at.name === 'value' ? late : c).push(set + ';');
          if (val.mask) u.push(`if ($$d & ${val.mask}) ${set};`);
        }
        continue;
      }
      const [, kind, rest] = m;
      // class:aktif  ==  class:aktif={aktif}
      if (at.value === true && kind === 'class') at.value = [{ e: rest, at: n.at }];
      if (at.value === true && kind !== 'on' && kind !== 'use' && kind !== 'animate' && kind !== 'transition' && kind !== 'in' && kind !== 'out') {
        fail(`"${at.name}" bir değer bekliyor`, n.at);
      }
      const valExpr = at.value === true ? null : at.value.length === 1 && at.value[0].e !== undefined ? at.value[0] : null;
      if (kind === 'on') {
        const [ev, ...mods] = rest.split('|');
        let flags = 0;
        for (const md of mods) { if (!(md in MODS)) fail(`Bilinmeyen olay değiştiricisi: ${md}`, n.at); flags |= MODS[md]; }
        if (!valExpr) fail(`on:${ev} bir fonksiyon bekliyor: on:${ev}={...}`, n.at);
        const e = expr(valExpr.e, valExpr.at, aliases);
        c.push(`$$on(${v}, ${q(ev)}, ${e.code}${flags ? ', ' + flags : ''});`);
      } else if (kind === 'class') {
        if (!valExpr) fail(`class:${rest} bir ifade bekliyor`, n.at);
        toggles.push({ name: rest, e: expr(valExpr.e, valExpr.at, aliases) });
      } else if (kind === 'bind') {
        if (!valExpr) fail(`bind:${rest} bir değişken bekliyor`, n.at);
        const target = expr(valExpr.e, valExpr.at, aliases);
        const assign = (rhs) => expr(`${valExpr.e} = ${rhs}`, valExpr.at, aliases).code;
        if (rest === 'value') {
          const num = inputType === 'number' || inputType === 'range';
          const ev = isSelect ? 'change' : 'input';
          const set = `$$prop(${v}, "value", $$s(${target.code}))`;
          (isSelect ? late : c).push(set + ';');
          if (target.mask) u.push(`if ($$d & ${target.mask}) ${set};`);
          c.push(`$$on(${v}, ${q(ev)}, () => { ${assign(num ? `$$num(${v}.value)` : `${v}.value`)}; });`);
        } else if (rest === 'checked') {
          const set = `$$prop(${v}, "checked", !!(${target.code}))`;
          c.push(set + ';');
          if (target.mask) u.push(`if ($$d & ${target.mask}) ${set};`);
          c.push(`$$on(${v}, "change", () => { ${assign(`${v}.checked`)}; });`);
        } else if (rest === 'this') {
          late.push(assign(v) + ';');
        } else if (rest === 'group') {
          // bind:group={secim} — radio: değer atanır; checkbox: diziye eklenir/çıkarılır
          const valueAttr = n.attrs.find((a) => a.name === 'value' && a.value !== true);
          if (!valueAttr) fail('bind:group bir value özniteliği ister: <input value={x} bind:group={secilen}>', n.at);
          const vv = attrValue(valueAttr.value, aliases);
          const val = { code: vv.js ?? q(vv.str), mask: vv.mask || 0 };
          const mask = target.mask | val.mask;
          if (inputType === 'checkbox') {
            const set = `$$prop(${v}, "checked", (${target.code}).includes(${val.code}))`;
            c.push(set + ';');
            if (mask) u.push(`if ($$d & ${mask}) ${set};`);
            c.push(`$$on(${v}, "change", () => { const $$gs = new Set(${target.code}); if (${v}.checked) $$gs.add(${val.code}); else $$gs.delete(${val.code}); ${assign('[...$$gs]')}; });`);
          } else {
            const set = `$$prop(${v}, "checked", (${target.code}) === (${val.code}))`;
            c.push(set + ';');
            if (mask) u.push(`if ($$d & ${mask}) ${set};`);
            c.push(`$$on(${v}, "change", () => { if (${v}.checked) ${assign(val.code)}; });`);
          }
        } else fail(`Desteklenmeyen bağlama: bind:${rest} (value, checked, group, this desteklenir)`, n.at);
      } else if (kind === 'use') {
        // use:aksiyon={param} — Svelte tarzı aksiyon; fn(node, param) -> {update, destroy}
        const param = valExpr ? expr(valExpr.e, valExpr.at, aliases) : { code: 'undefined', mask: 0 };
        const h = nid('h');
        c.push(`const ${h} = $$act(${v}, ${rest}, ${param.code});`);
        if (param.mask) u.push(`if ($$d & ${param.mask}) ${h}.u(${param.code});`);
        d.push(`${h}.x();`);
      } else if (kind === 'transition' || kind === 'in' || kind === 'out') {
        // transition:name={p} / in:name={p} / out:name={p}
        const param = valExpr ? expr(valExpr.e, valExpr.at, aliases) : { code: 'undefined', mask: 0 };
        const mode = kind === 'transition' ? 'both' : kind === 'in' ? 'in' : 'out';
        const trName = declared.has(rest) || aliases.has(rest) ? rest : q(rest);
        c.push(`$$trans(${v}, ${trName}, ${param.code}, ${q(mode)});`);
        if (param.mask) u.push(`if ($$d & ${param.mask}) $$trans(${v}, ${trName}, ${param.code}, ${q(mode)}, false);`);
      } else if (kind === 'animate') {
        if (!keyed) fail(`"${at.name}" anahtarlı {#each} bloğunun doğrudan öğesinde kullanılmalı`, n.at);
        const param = valExpr ? expr(valExpr.e, valExpr.at, aliases).code : 'undefined';
        const name = declared.has(rest) || aliases.has(rest) ? rest : q(rest);
        c.push(`$$move(${v}, ${name}, () => (${param}));`);
      } else {
        fail(`"${kind}:" yönergesi henüz desteklenmiyor`, n.at);
      }
    }

    // class özniteliği + kapsam sınıfı
    let classMask = 0;
    if (classAttr) {
      const val = attrValue(classAttr.value, aliases);
      if (val.js == null) c.push(`${v}.setAttribute("class", ${q(cls ? (val.str ? val.str + ' ' + cls : cls) : val.str)});`);
      else {
        const set = `$$attr(${v}, "class", $$cls(${val.js}, ${q(cls)}))`;
        c.push(set + ';');
        if (val.mask) { u.push(`if ($$d & ${val.mask}) ${set};`); classMask = val.mask; }
      }
    } else if (cls) c.push(`${v}.setAttribute("class", ${q(cls)});`);
    for (const t of toggles) {
      const set = `${v}.classList.toggle(${q(t.name)}, !!(${t.e.code}))`;
      c.push(set + ';');
      const mask = t.e.mask | classMask;
      if (mask) u.push(`if ($$d & ${mask}) ${set};`);
    }

    genChildren(n.children, v, aliases, { c, u, d }, svg && n.name !== 'foreignObject');
    c.push(...late);
    append(v, exits ? `$$rm(${v}${d.length ? `, () => { ${d.join(' ')} }` : ''});` : undefined);
  }

  const root = genFragment(tree.children, new Map());
  const js = [
    `import { ${HELPERS.join(', ')} } from ${q(resolveImport('ribbath'))};`,
    ...imports,
    ...hoisted,
    `export default $$component(function ($$props, $$c) {`,
    `const $$i = $$c.i;`,
    implicit.length ? `let ${implicit.join(', ')};` : '',
    body,
    propsCode,
    reactiveCode,
    `return ${root};`,
    `}, ${q(css)}, ${q(cls)});`,
    '',
  ].filter((l) => l !== '').join('\n');
  return { js, css, cls };

  // ---------------------------------------------------------------- SSR kod üretimi
  // Aynı şablon ağacından HTML dizesi üreten bir fonksiyon yazar.
  function compileSsr() {
    const exprS = (code, at) => expr(code, at, new Map()).code;

    function genS(rawChildren, out, svg) {
      for (const n of cleanWs(rawChildren)) {
        if (n.type === 'Text') out.push(`$$o += ${q(escHtml(n.data))};`);
        else if (n.type === 'Expr') out.push(`$$o += $$esc(${exprS(n.expr, n.at)});`);
        else if (n.type === 'Html') out.push(`$$o += $$s(${exprS(n.expr, n.at)});`);
        else if (n.type === 'Const') out.push(`const ${n.name} = ${exprS(n.expr, n.at)};`);
        else if (n.type === 'Element') genElS(n, out, svg || n.name === 'svg');
        else if (n.type === 'Slot') out.push(`if ($$props.$$slot) $$o += $$props.$$slot();`);
        else if (n.type === 'If') {
          n.branches.forEach((b, i) => {
            out.push(`${i ? '} else ' : ''}if (${exprS(b.cond, b.at)}) {`);
            genS(b.children, out, svg);
          });
          if (n.else) { out.push('} else {'); genS(n.else.children, out, svg); }
          out.push('}');
        } else if (n.type === 'Each') {
          const l = nid('l');
          out.push(`{ const ${l} = Array.from(${exprS(n.expr, n.at)} ?? []);`);
          if (n.else) { out.push(`if (!${l}.length) {`); genS(n.else.children, out, svg); out.push('}'); }
          out.push(`for (let $$k = 0; $$k < ${l}.length; $$k++) { let ${n.pattern} = ${l}[$$k];${n.index ? ` let ${n.index} = $$k;` : ''}`);
          genS(n.body.children, out, svg);
          out.push('} }');
        } else if (n.type === 'Await') {
          const pv = nid('p');
          out.push(`{ const ${pv} = ${exprS(n.expr, n.at)};`);
          out.push(`if (${pv} && typeof ${pv}.then === 'function') {`);
          if (n.pending) genS(n.pending.children, out, svg);
          out.push('} else {');
          if (n.then) { out.push(n.then.value ? `let ${n.then.value} = ${pv};` : ''); genS(n.then.children, out, svg); }
          out.push('} }');
        } else if (n.type === 'Component') {
          const entries = n.attrs.filter((at) => !/^(on|bind|class|use|transition|in|out|animate):/.test(at.name)).map((at) => {
            const v = attrValue(at.value, new Map());
            return `${q(at.name)}: ${v.js ?? (v.bool ? 'true' : q(v.str))}`;
          });
          if (cleanWs(n.children).length) {
            const inner = [];
            genS(n.children, inner, svg);
            entries.push(`$$slot: () => { let $$o = ''; ${inner.join('\n')} return $$o; }`);
          }
          out.push(`$$o += ${n.name}.render({ ${entries.join(', ')} }, $$css);`);
        }
      }
    }

    function genElS(n, out, svg) {
      if (isStatic(n)) { out.push(`$$o += ${q(staticHtml(n))};`); return; }
      out.push(`$$o += ${q('<' + n.name)};`);
      let classJs = null;
      const toggles = [];
      let bindValue = null, bindChecked = null;
      for (const at of n.attrs) {
        const m = /^(on|bind|class|use|transition|in|out|animate):(.+)$/.exec(at.name);
        if (m && m[1] === 'class' && at.value === true) at.value = [{ e: m[2], at: n.at }];
        const ve = at.value !== true && at.value.length === 1 && at.value[0].e !== undefined ? at.value[0] : null;
        if (m) {
          if (m[1] === 'class' && ve) toggles.push(`(${exprS(ve.e, ve.at)}) ? ${q(' ' + m[2])} : ""`);
          else if (m[1] === 'bind' && m[2] === 'value' && ve) bindValue = exprS(ve.e, ve.at);
          else if (m[1] === 'bind' && m[2] === 'checked' && ve) bindChecked = exprS(ve.e, ve.at);
          continue;
        }
        const v = attrValue(at.value, new Map());
        if (at.name === 'class') { classJs = v.js ?? q(v.str); continue; }
        if (v.js == null) {
          const str = YOL_ATTR.has(at.name) ? tabanla(v.str) : v.str;
          out.push(`$$o += ${q(v.bool ? ` ${at.name}` : ` ${at.name}="${escAttr(str)}"`)};`);
        } else out.push(`$$o += $$ssrAttr(${q(at.name)}, ${yolJs(at.name, v.js)});`);
      }
      if (classJs || cls || toggles.length) {
        out.push(`$$o += $$ssrCls(${classJs ?? '""'}, ${q(cls)}${toggles.length ? ` + ${toggles.map((t) => `(${t})`).join(' + ')}` : ''});`);
      }
      if (bindValue && n.name !== 'textarea' && n.name !== 'select') out.push(`$$o += $$ssrAttr("value", ${bindValue});`);
      if (bindChecked) out.push(`$$o += $$ssrAttr("checked", !!(${bindChecked}));`);
      out.push(`$$o += ">";`);
      if (VOID.has(n.name.toLowerCase())) return;
      if (bindValue && n.name === 'textarea') out.push(`$$o += $$esc(${bindValue});`);
      else genS(n.children, out, svg && n.name !== 'foreignObject');
      out.push(`$$o += ${q('</' + n.name + '>')};`);
    }

    const out = [];
    genS(tree.children, out, false);
    // <script context="sunucu">: modül seviyesinde, yalnızca sunucuda çalışır
    let serverCode = '';
    if (serverScript.trim()) {
      let sast;
      try { sast = parseProgram(serverScript); } catch (e) { fail('Sunucu betiği sözdizimi hatası: ' + cleanMsg(e), serverOffset + (e.pos ?? 0)); }
      const edits = [];
      for (const st of sast.body) {
        const src = (st.type === 'ImportDeclaration' || st.type === 'ExportAllDeclaration' || st.type === 'ExportNamedDeclaration') && st.source;
        if (src) edits.push([src.start, src.end, q(resolveImport(src.value))]);
      }
      let pos = 0;
      for (const [s, e, t] of edits) { serverCode += serverScript.slice(pos, s) + t; pos = e; }
      serverCode += serverScript.slice(pos);
    }
    const js = [
      `import { ${SSR_HELPERS.join(', ')} } from ${q(resolveImport('ribbath/ssr'))};`,
      ...imports,
      serverCode,
      `export default $$ssrComponent(function ($$props, $$css) {`,
      `const $$i = (m, v) => v;`,
      implicit.length ? `let ${implicit.join(', ')};` : '',
      body,
      reactiveCode,
      `let $$o = '';`,
      ...out,
      `return $$o;`,
      `}, ${q(css)}, ${q(cls)});`,
      '',
    ].filter((l) => l !== '').join('\n');
    return { js, css, cls };
  }
}








