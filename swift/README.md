# Swift

The Swift implementation of `mhkv` — both the core library (`MHKV`) and the C interface
(`CMHKV` / `MHKVC`) that the other language bindings in this repository build against.

[`Package.swift`](../Package.swift) stays at the repository root because Swift Package Manager
requires the package manifest at the root for URL dependencies, with each target's `path` pointing
into this directory.

## Layout

| Directory | Contents |
| --- | --- |
| [`Sources/MHKV`](Sources/MHKV) | The Swift library and core (`StoreInstance`, format, locking, change tracking, traits) |
| [`Sources/CMHKVCrypto`](Sources/CMHKVCrypto) | Prefixed C primitives for AES, CFB-128, MD5, CRC-32, recursive lock, and atomics |
| [`Sources/_MHKVFoundation`](Sources/_MHKVFoundation) | Thin shim importing `FoundationEssentials` where available |
| [`Sources/_MHKVLibC`](Sources/_MHKVLibC) | Thin shim importing the platform's C library |
| [`Sources/CMHKV`](Sources/CMHKV) | The public C header ([`mhkv.h`](Sources/CMHKV/include/mhkv.h)) |
| [`Sources/MHKVC`](Sources/MHKVC) | `@c @implementation` bridge implementing `mhkv.h` |
| [`Wasm`](Wasm) | A package that links the C interface into one WebAssembly module |
| [`Tests/MHKVTests`](Tests/MHKVTests) | Public API, trait, C interface, and upstream compatibility tests |
| [`Tests/MHKVCoreTests`](Tests/MHKVCoreTests) | Core internals, durability, rewrite journal, and golden format fixture tests |

## Documentation & testing

For installation, usage, traits, and API documentation, see the root [`README.md`](../README.md).

Run the test suite from the repository root:

```sh
swift test
swift test --disable-default-traits
swift test --traits Foundation,Logging,Sharing,UUIDV7,Tagged
```
