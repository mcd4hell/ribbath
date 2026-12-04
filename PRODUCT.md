# Product

<!-- impeccable:product-schema 1 -->

## Platform

Web.

## Stack

Ribbath is a Rust-native compiler and web server for `.rib` templates. The Cargo workspace contains the parser, CSS scoper, native renderer, HTTP server, and browser runtime compiled to WebAssembly. The previous JavaScript framework remains documented during migration.

## Users

Developers building websites, developer portals, and web applications who want file-based routing, server rendering, static export, and control over browser runtime cost.

## Product purpose

- **Ribbath** compiles templates, resolves routes, renders request data, and exports static pages.
- **darkrib** is the component kit and gallery. It demonstrates native form controls, actions, feedback, disclosures, and tables.

## Brand commitments

Use the names Ribbath and darkrib. The new interface and primary documentation are in English. The darkrib gallery uses self-hosted Montserrat and light, dark, and system themes.

## Evidence

The [request-time SSR benchmark](bench/README.md) documents the measured workload, versions, throughput, latency, and response sizes. Design decisions are recorded in [DESIGN.md](DESIGN.md).

## Product principles

1. Deliver HTML on the first response.
2. Keep routing and compiling native.
3. Use browser-native controls where they meet the interaction need.
4. Tie performance claims to reproducible workloads.
