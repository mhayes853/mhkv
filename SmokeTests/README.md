# Smoke tests

A package of its own that depends on the library as an app does.

`EmbeddedSmoke` is built with Embedded Swift for WebAssembly. It opens stores, plain and encrypted,
through the C interface and the Swift API, and checks what it reads back from their files:

```sh
Scripts/test-embedded-wasm.sh swift-6.3.2-RELEASE_wasm-embedded
```

That needs the Swift 6.3.2 toolchain, its
[Swift SDK for WASI](https://www.swift.org/documentation/articles/wasm-getting-started.html), and
[Wasmtime](https://wasmtime.dev).

Building the library alone does not show that it works in Embedded Swift. The compiler specializes a
generic function where it is called, so one it has no support for, such as a function over a
parameter pack, is only an error in a program that calls it. Missing symbols only show when a program
is linked. When you add a generic function to the library, call it here too.
