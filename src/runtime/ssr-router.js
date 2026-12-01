// Sunucuda yönlendirici çağrıları etkisizdir; `konum` o anki isteğin adresini verir.
export function git() {}
export function start() {}
export const konum = {
  subscribe(f) {
    f(globalThis.__ribKonum || new URL('http://localhost/'));
    return () => {};
  },
};

// ---- English aliases (global naming)
export { konum as location, git as navigate };
