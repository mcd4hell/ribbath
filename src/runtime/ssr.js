// Sunucu tarafı render yardımcıları: bileşenler HTML dizesi üretir.
export { $$ne, $$s, $$sub, $$yol } from './index.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const $$esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) => ESC[c]));
export const $$escAttr = $$esc;

export function $$ssrAttr(name, v) {
  if (v == null || v === false) return '';
  if (v === true) return ' ' + name;
  return ` ${name}="${$$esc(v)}"`;
}

export function $$ssrCls(v, sc) {
  const s = [v == null || v === false ? '' : String(v), sc].filter(Boolean).join(' ').trim();
  return s ? ` class="${$$esc(s)}"` : '';
}

export function $$ssrComponent(fn, css, id) {
  return {
    $$rib: true,
    /** props -> HTML; cssMap verilirse kullanılan stiller toplanır */
    render(props = {}, cssMap) {
      if (css && cssMap) cssMap.set(id, css);
      return fn(props, cssMap);
    },
  };
}
