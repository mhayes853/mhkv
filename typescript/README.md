# TypeScript bindings for mhkv

TypeScript bindings for [mhkv](https://github.com/mhayes853/mhkv), split into a
shared zero-dependency core and pluggable runtime backends:

- [`packages/mhkv-core`](packages/mhkv-core) — shared idiomatic API, raw backend contract (`MHKVRaw`), typed keys & JSON/Standard Schema codecs, and optional React hooks (`mhkv-core/react`).
- [`packages/node-mhkv`](packages/node-mhkv) — Node.js, Bun, and Deno backend using a Node-API (N-API v8) C bridge over `libswiftmmkv.{so,dylib}` built by [`Scripts/build-c-library.sh`](../Scripts/build-c-library.sh).
- [`packages/react-native-mhkv`](packages/react-native-mhkv) — React Native (iOS & Android) backend using a pure C++ JSI TurboModule linking `SwiftMMKVC`, drop-in compatible with `react-native-mmkv` v4.
- [`e2e/react-native`](e2e/react-native) — dedicated Expo/React Native E2E test app.

All backends reach MMKV solely through [`swiftmmkv.h`](../swift/Sources/CSwiftMMKV/include/swiftmmkv.h)
and verify `swiftmmkv_abi_version()` on load.

## Installation & building

```sh
cd typescript
npm install
npm run build
npm test
```

Building `node-mhkv` invokes [`Scripts/build-c-library.sh`](../Scripts/build-c-library.sh)
(requiring Swift 6.3+, a C11 compiler, and `zlib1g-dev` on Linux). Set `SWIFTMMKV_LIB_DIR` to a
directory holding a prebuilt `libswiftmmkv.{so,dylib}` and `swiftmmkv.h` to build without Swift.

## Quick start

```ts
import { Expiry, Key, Mode, open } from 'node-mhkv';

using store = open({
  directory: '/var/lib/app/mmkv',
  mode: Mode.SINGLE_PROCESS,
});

store.setString('username', 'blob');
store.setDouble('volume', 0.8);
store.setInt64('snowflake', 9007199254740993n);
store.setJSON('settings', { theme: 'dark' }, { expiry: Expiry.after(3600) });

const username = store.getString('username'); // 'blob' | undefined
const volume = store.getDouble('volume') ?? 1;
```

## Core concepts

### Opening & configuration
Pass all configuration as an options object to `open({ directory, mode, ... })` or
`openTemporary(options?)`. There is no global store configuration. `mode` is required on `open()`
(`Mode.SINGLE_PROCESS` or `Mode.MULTI_PROCESS`).

### Store lifetime
Call `store.close()` (or use `using store = open(...)` via `Symbol.dispose`) to release the
store's files so they can be removed or restored over. A closed store remains safe to call: reads
return `undefined`, writes return `false`, and status operations throw `MMKVError('store-is-closed')`.
The underlying C handle is freed via `FinalizationRegistry` once the last JS reference is collected.

### Values & writes
Every wire type in `swiftmmkv.h` has explicit getters and setters (`Boolean`, `Int32`, `Uint32`,
`Int64`/`Uint64` as `bigint`, `Float`, `Double`, `String`, `Bytes` as `Uint8Array`, `Strings` as
`string[]`). Missing keys return `undefined`, distinct from `0`, `false`, or `""`. Writes return a
`boolean` and do not throw on store rejection (empty key, read-only, suspended, closed, item size
limit, or invalid expiry).

### Errors
Every non-`SWIFTMMKV_OK` status becomes an `MMKVError` carrying both `code` (a string literal union
of every status) and `rawStatus` (the C `swiftmmkv_status` integer). That includes `store.sync()`,
which throws when the contents did not reach the disk or the store is suspended or closed. Opening
an encrypted store with another key throws `wrong-encryption-key` and leaves its files alone. The key
is found to be wrong because the data does not decode with it, which misses about one store in a
thousand, so do not use it to check a key that somebody typed.

### Typed keys & caller-chosen coding
`Key.*` constructs typed keys (with optional `{ default }`), `Key.json` adds JSON serialization
with optional Standard Schema (`Zod`, `Valibot`, `ArkType`, etc.) validation and zero runtime
dependencies, and `Key.coded` accepts any caller-provided string or `Uint8Array` serializer.

### Exclusive lock
`store.withExclusiveLock((s) => ...)` holds the OS thread lock for a synchronous callback and
returns `{ locked: true, value }` or `{ locked: false }` if the store is suspended or closed.
Async/Promise-returning callbacks, calling `close()` or `suspend()` inside the block, and thread
mismatches on unlock all throw immediately. `store.update(key, updater)` wraps read-modify-write
in an exclusive lock.

### Changes, subscriptions & expiry
- `store.subscribe`, `store.subscribeKey`, `store.subscribeUnder`, and `store.subscribeValue`
  return a `Subscription` with idempotent `.cancel()` / `.remove()` / `[Symbol.dispose]()`.
- `store.changes()` and `store.values(key)` expose changes as coalescing `AsyncIterable`s.
- A `ChangeBatch` names its `keys`, including those another process changed (`isExternal`). A batch
  without keys means any key may have changed: after a close, a resume, a restore, or a change by
  another process that could not be narrowed to keys.
- Expiry is always an explicit write option (`{ expiry: Expiry.after(60) }`, `Expiry.at(date)`,
  `Expiry.never()`), never an implicit default.

### Directories, backups, maintenance, logging & integrity failures
- `directory(path)` exposes `containsStore`, `isStoreValid`, `removeStore`, `removeAllStores`,
  `backUpStore`, `backUpAllStores`, `restoreStore`, and `restoreAllStores`.
- `store.byteSize`, `store.usedByteSize`, `store.trim()`, `store.releaseMemory()`, `store.sync()`,
  `store.rekey()`, `store.disableExpiry()`, `store.backUp()`, and `store.restore()`.
- `log.minimumLevel`, `log.setHandler(fn | null)`, and `subscribeToIntegrityFailures(fn)`.

### Threads & callbacks
`MMKVStore` is safe to use across Node `worker_threads` and native RN threads. Change, log, and
integrity callbacks copy C-owned strings synchronously before hopping onto the JS thread via
`napi_threadsafe_function` (Node) or `CallInvoker` (React Native), and contexts remain alive until
the C release function runs.

### Documented `should` departures from `BINDINGS.md`
- **`createMMKV()` drop-in compatibility:** While `open()` strictly requires `directory` and
  `mode`, `createMMKV(config?)` defaults `mode` to `'single-process'` (and `path` to
  `defaultDirectory()` in `react-native-mhkv`), and `MMKVStore` includes `react-native-mmkv`
  v4 aliases (`getNumber`, `getBuffer`, `getAllKeys`, `clearAll`, `size`, `recrypt`,
  `importAllFrom`, `addOnValueChangedListener`) so existing `react-native-mmkv` codebases can drop
  in `react-native-mhkv` by changing only their import path.
