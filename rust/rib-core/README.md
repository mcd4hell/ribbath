# rib-core

The Rust parser, CSS scoper, and server-rendering compiler for Ribbath. The parser uses the same UTF-16 source offsets as the earlier JavaScript implementation. The native renderer lowers templates to compiled HTML output instructions.

From the repository root:

```sh
cargo build --locked --release -p rib-core
cargo test --locked -p rib-core
node test/rust-cross-check.mjs
```

The parser diagnostic binary is at `target/release/rib-core`:

```sh
rib-core parse-template <file|->
rib-core split-source <file|->
rib-core scope-css <file|-> <class>
rib-core bench <file> [iterations]
```

For the complete native serving and build path, see [Native Ribbath](../../docs/native.md).
