// JavaScript analiz yardımcıları: tanımlayıcı toplama, kapsam takibi ve
// reaktif atamaların `$$i(maske, ...)` ile sarmalanması.
import * as acorn from 'acorn';

export const OPTS = { ecmaVersion: 'latest', sourceType: 'module' };

export function parseProgram(code) {
  return acorn.parse(code, OPTS);
}

export function parseExpression(code) {
  const node = acorn.parseExpressionAt(code, 0, OPTS);
  if (code.slice(node.end).trim() !== '') {
    const err = new SyntaxError(`Beklenmeyen karakter (${code.slice(node.end).trim().slice(0, 20)})`);
    err.pos = node.end;
    throw err;
  }
  return node;
}

const isNode = (v) => v && typeof v.type === 'string';

/** Bir desen (pattern) içindeki tüm bağlanan isimler. */
export function patternNames(p, out = []) {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier': out.push(p.name); break;
    case 'ObjectPattern': for (const pr of p.properties) patternNames(pr.type === 'RestElement' ? pr.argument : pr.value, out); break;
    case 'ArrayPattern': for (const e of p.elements) patternNames(e, out); break;
    case 'AssignmentPattern': patternNames(p.left, out); break;
    case 'RestElement': patternNames(p.argument, out); break;
  }
  return out;
}

/** Atama hedefindeki "kök" isimler: `a`, `a.b[c]` -> a, `[a, b]` -> a,b */
function targetRoots(p, out = []) {
  if (!p) return out;
  if (p.type === 'MemberExpression') {
    let o = p;
    while (o.type === 'MemberExpression') o = o.object;
    if (o.type === 'Identifier') out.push(o.name);
    return out;
  }
  switch (p.type) {
    case 'Identifier': out.push(p.name); break;
    case 'ObjectPattern': for (const pr of p.properties) targetRoots(pr.type === 'RestElement' ? pr.argument : pr.value, out); break;
    case 'ArrayPattern': for (const e of p.elements) targetRoots(e, out); break;
    case 'AssignmentPattern': targetRoots(p.left, out); break;
    case 'RestElement': targetRoots(p.argument, out); break;
  }
  return out;
}

/** Bir fonksiyonun kendi kapsamında tanımladığı isimler (iç içe fonksiyonlara girmeden). */
function declaredIn(fn) {
  const names = new Set();
  for (const p of fn.params) patternNames(p, [...[]]).forEach((n) => names.add(n));
  if (fn.type === 'FunctionExpression' && fn.id) names.add(fn.id.name);
  const visit = (n) => {
    if (!isNode(n)) return;
    if (n.type === 'VariableDeclaration') for (const d of n.declarations) patternNames(d.id).forEach((x) => names.add(x));
    if (n.type === 'FunctionDeclaration' && n.id) { names.add(n.id.name); return; }
    if (n.type === 'ClassDeclaration' && n.id) names.add(n.id.name);
    if (n.type === 'CatchClause' && n.param) patternNames(n.param).forEach((x) => names.add(x));
    if (/Function/.test(n.type)) return;
    for (const k in n) {
      const v = n[k];
      if (Array.isArray(v)) v.forEach(visit);
      else if (isNode(v)) visit(v);
    }
  };
  visit(fn.body);
  return names;
}

/**
 * Ağacı kapsam bilgisiyle gezer. cb(node, parent, shadowed(name), depth)
 */
export function walkScoped(root, cb, initialScopes = []) {
  const visit = (node, parent, scopes, depth) => {
    let s = scopes;
    if (/Function/.test(node.type)) s = [...scopes, declaredIn(node)];
    const shadowed = (name) => s.some((set) => set.has(name));
    cb(node, parent, shadowed, depth);
    for (const k in node) {
      if (k === 'type') continue;
      const v = node[k];
      if (Array.isArray(v)) { for (const c of v) if (isNode(c)) visit(c, node, s, depth + 1); }
      else if (isNode(v)) visit(v, node, s, depth + 1);
    }
  };
  visit(root, null, initialScopes, 0);
}

/** Bir ifadede okunan (gölgelenmemiş) serbest tanımlayıcılar. */
export function freeIdentifiers(node) {
  const out = new Set();
  walkScoped(node, (n, parent, shadowed) => {
    if (n.type !== 'Identifier') return;
    if (parent) {
      if (parent.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
      if ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && parent.key === n && !parent.computed && !parent.shorthand) return;
      if (parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement') return;
    }
    if (!shadowed(n.name)) out.add(n.name);
  });
  return out;
}

/**
 * Reaktif değişkenlere yapılan atamaları bulur ve ekleme (insert) listesi üretir.
 * resolve(name) -> maske (0 ise reaktif değil)
 */
export function mutationInserts(root, resolve, initialScopes = [], wrap = null) {
  const inserts = [];
  walkScoped(root, (n, parent, shadowed, depth) => {
    let roots;
    if (n.type === 'AssignmentExpression') roots = targetRoots(n.left);
    else if (n.type === 'UpdateExpression') roots = targetRoots(n.argument);
    else return;
    let mask = 0;
    const live = roots.filter((r) => !shadowed(r));
    for (const r of live) mask |= resolve(r);
    if (!mask) return;
    // isteğe bağlı dış sarmalayıcı (ör. `$store = x` -> store.set)
    const w = wrap && wrap(live);
    if (w) inserts.push({ pos: n.start, text: w[0], open: true, depth: depth - 0.5 });
    inserts.push({ pos: n.start, text: `$$i(${mask}, `, open: true, depth });
    inserts.push({ pos: n.end, text: ')', open: false, depth });
    if (w) inserts.push({ pos: n.end, text: w[1], open: false, depth: depth - 0.5 });
  }, initialScopes);
  return inserts;
}

/** Ekleme listesini [start, end) aralığındaki koda uygular. */
export function applyInserts(code, inserts, start = 0, end = code.length) {
  const list = inserts
    .filter((x) => (x.open ? x.pos >= start && x.pos < end : x.pos > start && x.pos <= end))
    .sort((a, b) => {
      if (a.pos !== b.pos) return a.pos - b.pos;
      if (a.open !== b.open) return a.open ? 1 : -1; // önce kapanışlar
      return a.open ? a.depth - b.depth : b.depth - a.depth;
    });
  let out = '', cur = start;
  for (const ins of list) {
    out += code.slice(cur, ins.pos) + ins.text;
    cur = ins.pos;
  }
  return out + code.slice(cur, end);
}
