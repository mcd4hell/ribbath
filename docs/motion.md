# Ribbath motion engine

The JavaScript framework uses the same Web Animations player for element transitions, keyed-list moves, and page changes. Starting a new animation on the same element and channel cancels the previous one. Animations on separate channels can run together. For the Rust-native framework, see [page navigation](native.md#page-navigation).

## Enter and exit

```html
<section transition:fly={{ y: '100%', duration: 240, out: { duration: 150 } }}>
  <slot />
</section>
```

Built-in transitions include `fade`, `fly`, `slide`, `scale`, `blur`, and `reveal`. Use `in:` and `out:` to select effects independently. Set shared options with `duration`, `delay`, and `easing`. Use the `in` and `out` objects for direction-specific timing. The shared delay applies on entry. Set `out.delay` to delay the exit.

A custom transition takes `(node, params, { direction })` and returns the `keyframes` from hidden to visible. The engine reverses those frames on exit. Use `{}` as the last frame to retain the element’s computed styles. Changing parameters updates future transitions without replaying the entry.

## Keyed list movement

```html
{#each tasks as task (task.id)}
  <div animate:flip={{ duration: 205 }}>{task.title}</div>
{/each}
```

Apply `animate:flip` to a direct child of a keyed loop. The engine measures its old and new positions and moves the same DOM node. A custom `animate:move` function takes `(node, { from, to }, params)` and can return `keyframes`, `duration`, `easing`, and `delay`.

## Page transitions

Set `sayfaAnimasyonu: true` in `rib.config.js` for a short opacity transition. The legacy demo uses 165 ms. Pass an object to customize it.

```js
sayfaAnimasyonu: {
  duration: 180,
  keyframes: [{ opacity: 0.6 }, {}],
  reducedMotion: 'skip',
},
```

The first server-rendered page appears immediately. On later navigations, the outlet animates once the new route commits. Links and browser Back and Forward work during the animation. A custom client entry point can enable the same behavior with `start(routes, { motion: true })`.

## JavaScript control

```js
import { animateMotion, motionEasing } from 'ribbath';

const handle = animateMotion(node, [{ opacity: 0.4 }, {}], {
  channel: 'feedback',
  duration: 180,
  easing: motionEasing.enter,
  reducedMotion: 'fade',
});
const result = await handle.finished; // 'finished', 'cancelled', or 'skipped'
```

Use `handle.cancel()` to stop playback. Under reduced motion, `'fade'` limits the effect to up to 100 ms of opacity, `'skip'` skips it, and `'allow'` plays it as configured. Keyed layout animations are skipped under reduced motion.
