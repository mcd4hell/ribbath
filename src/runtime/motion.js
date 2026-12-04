// Shared Web Animations playback for transitions, keyed lists and routing.
export const motionEasing = Object.freeze({
  enter: 'cubic-bezier(0.16, 1, 0.3, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  layout: 'cubic-bezier(0.2, 0.75, 0.25, 1)',
});

const active = new WeakMap();
let preference;
export function prefersReducedMotion() {
  preference ??= globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  return preference?.matches === true;
}

export function cancelMotion(node, channel) {
  active.get(node)?.get(channel)?.animation.cancel();
}

/** Play keyframes on a named channel. Completion resolves even if cancelled or skipped. */
export function animateMotion(node, frames, options = {}) {
  const channel = options.channel ?? 'default';
  cancelMotion(node, channel);

  let duration = options.duration ?? 200;
  let delay = options.delay ?? 0;
  if (prefersReducedMotion() && options.reducedMotion !== 'allow') {
    if (options.reducedMotion === 'fade' && Array.isArray(frames) && frames.some((f) => 'opacity' in f)) {
      frames = frames.map(({ opacity, offset }) => ({ ...(opacity === undefined ? {} : { opacity }), offset }));
      duration = Math.min(duration, 100);
      delay = 0;
    } else return skipped;
  }
  if (duration <= 0 || typeof node?.animate !== 'function' || (Array.isArray(frames) && !frames.length)) return skipped;

  let animation;
  try {
    animation = node.animate(frames, {
      duration, delay, easing: options.easing ?? motionEasing.enter,
      fill: options.fill ?? 'backwards', composite: options.composite ?? 'replace',
    });
  } catch { return skipped; }

  const channels = active.get(node) || new Map();
  active.set(node, channels);
  const control = {
    animation,
    finished: animation.finished.then(() => 'finished', () => 'cancelled').then((status) => {
      if (channels.get(channel) === control) channels.delete(channel);
      return status;
    }),
    cancel: () => animation.cancel(),
  };
  channels.set(channel, control);
  return control;
}

const skipped = Object.freeze({ animation: null, finished: Promise.resolve('skipped'), cancel() {} });
const transitions = new WeakMap();
const moves = new WeakMap();
const outros = new Map();
let skipOutro = false;
let outroGroup;

const length = (n) => typeof n === 'number' ? `${n}px` : n;
function preset(name, p) {
  const opacity = p.opacity ?? 0;
  switch (name) {
    case 'slide': return [{ translate: p.axis === 'x' ? `${length(p.x ?? p.y ?? '-100%')} 0` : `0 ${length(p.y ?? p.x ?? '-100%')}`, opacity }, {}];
    case 'fly': return [{ translate: `${length(p.x ?? 0)} ${length(p.y ?? 0)}`, opacity }, {}];
    case 'scale': return [{ scale: p.start ?? 0.8, opacity }, {}];
    case 'blur': return [{ filter: `blur(${length(p.amount ?? 5)})`, opacity }, {}];
    case 'reveal': return [{ clipPath: 'inset(0 0 100% 0)', opacity }, { clipPath: 'inset(0 0 0 0)' }];
    default: return [{ opacity }, {}];
  }
}

function playTransition(node, state, direction, current) {
  const { name, params } = state[direction];
  const custom = typeof name === 'function' ? name(node, params, { direction }) || {} : {};
  let frames = custom.keyframes || custom.kf || preset(name, params);
  if (direction === 'out') {
    frames = Array.from(frames).reverse().map((frame) => frame.offset == null ? frame : { ...frame, offset: 1 - frame.offset });
    if (current && frames.length) {
      const style = getComputedStyle(node);
      const first = { ...frames[0] };
      const properties = new Set(frames.flatMap((frame) => Object.keys(frame)));
      for (const property of properties) {
        if (property !== 'offset' && property !== 'easing' && property !== 'composite') first[property] = style[property];
      }
      frames[0] = first;
    }
  }
  const options = { ...params, ...custom, ...params[direction], ...custom[direction] };
  return animateMotion(node, frames, {
    channel: 'transition', duration: options.duration ?? (direction === 'in' ? 220 : 150),
    delay: direction === 'in' ? options.delay : (custom.out?.delay ?? params.out?.delay ?? 0),
    easing: options.easing ?? motionEasing[direction === 'in' ? 'enter' : 'exit'],
    reducedMotion: options.reducedMotion ?? 'fade',
    fill: direction === 'out' ? 'both' : 'backwards',
  });
}

export function setTransition(node, name, params, mode, intro) {
  let state = transitions.get(node);
  if (!state) transitions.set(node, state = {});
  const config = { name, params: params || {} };
  if (mode !== 'in') state.out = config;
  if (mode !== 'out') {
    state.in = config;
    if (intro && !state.scheduled) {
      state.scheduled = true;
      queueMicrotask(() => {
        if (node.isConnected && !outros.has(node)) state.entering = playTransition(node, state, 'in');
      });
    }
  }
}

export function removeWithMotion(node, remove) {
  if (node.nodeType !== 1) { remove(); return; }
  if (outros.has(node)) return;
  const state = transitions.get(node);
  if (skipOutro || !state?.out || !node.isConnected) {
    cancelMotion(node, 'transition');
    cancelMotion(node, 'layout');
    remove();
    return;
  }

  const entering = state.entering?.animation;
  let control;
  try { control = playTransition(node, state, 'out', entering?.playState === 'running'); }
  catch (error) { cancelMotion(node, 'transition'); remove(); throw error; }
  if (!control.animation) { cancelMotion(node, 'layout'); remove(); return; }
  node.inert = true;
  const group = outroGroup;
  const finish = () => {
    if (!outros.delete(node)) return;
    group?.delete(finish);
    control.cancel();
    cancelMotion(node, 'layout');
    remove();
  };
  outros.set(node, finish);
  group?.add(finish);
  control.finished.then(finish);
}

export function collectOutros(fn) {
  const previous = outroGroup;
  const group = new Set();
  outroGroup = group;
  try { fn(); } finally { outroGroup = previous; }
  if (group.size) return () => { for (const finish of group) finish(); };
}

export function withoutOutros(root, fn) {
  const previous = skipOutro;
  skipOutro = true;
  try {
    for (const [node, finish] of outros) if (root?.contains(node)) finish();
    return fn();
  } finally { skipOutro = previous; }
}

export function setMove(node, name, params) { moves.set(node, { name, params }); }
export function hasMove(node) { return moves.has(node); }

export function playMove(node, from, to) {
  const dx = from.left - to.left, dy = from.top - to.top;
  if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) return;
  const move = moves.get(node);
  const params = move?.params() || {};
  const custom = typeof move?.name === 'function' ? move.name(node, { from, to }, params) || {} : {};
  const frames = custom.keyframes || [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }];
  animateMotion(node, frames, {
    duration: 200, easing: motionEasing.layout, composite: custom.keyframes ? 'replace' : 'add',
    ...params, ...custom, channel: 'layout', reducedMotion: 'skip',
  });
}
