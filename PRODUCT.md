# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Ribbath (this repo's own compiler + framework) with darkrib (this repo's utility CSS framework). No third-party UI framework.

## Users

Web developers, Turkish-speaking first and international second (documentation in TR + EN). They build websites and app-like web UIs and want Next.js-style ergonomics with a much smaller, faster runtime.

## Product Purpose

- **Ribbath:** a compiled component language (`.rib`) and web framework. File-based routing, SSR, server data loaders, API routes, a dev server and static builds. No virtual DOM.
- **darkrib:** a Tailwind-compatible utility CSS framework (same class names as Tailwind) that is OLED-dark only and follows iOS / Apple HIG visual conventions. It also ships iOS component classes (`ios-*`). CSS is generated on demand from the classes actually used.

Success: a developer who knows Tailwind can style a Ribbath app with darkrib immediately, and the result looks and feels like a native dark-mode iOS app on a phone.

## Positioning

The compiler resolves reactivity at build time with bitmask dependency tracking, so updates touch only the dependent DOM nodes. The client runtime plus router is about 4.6 KB gzip. darkrib is dark-first by design (true #000 backgrounds for OLED), not a light framework with a dark variant.

## Capabilities and Constraints

- Class names must match Tailwind's naming so existing knowledge transfers. iOS-specific additions are new names (`ios-*`, `material-*`, `*-safe`, iOS text styles). They never rename Tailwind's classes.
- OLED dark only: there is no light theme.
- Keywords and CLI commands are in Turkish (`gelistir`, `derle`, `baslat`). English aliases exist (`dev`, `build`, `start`).
- Public open-source repository on GitHub (account mcd4hell, repo `ribbath`).

## Brand Commitments

- Names: "Ribbath" (framework/language) and "darkrib" (CSS framework, lowercase).
- Look and feel binding from the user: iOS / iPhone style, OLED dark, "a Tailwind copy".

## Evidence on Hand

- Measured: client runtime + router 4.6 KB gzip, example build in about 65 ms, local SSR responses about 3 ms. No public benchmarks against other frameworks exist yet; do not claim comparisons.
- No users, testimonials or adoption numbers exist. Do not fabricate them.

## Product Principles

1. Ship less JavaScript: every runtime byte must earn its place.
2. Familiar over novel for APIs: Tailwind class names, Svelte-like template syntax.
3. Native feel on the phone: iOS conventions over generic web conventions.
4. Server-first output: pages arrive as real HTML.
