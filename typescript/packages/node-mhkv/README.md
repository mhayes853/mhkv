# node-mhkv

Node.js, Bun, and Deno bindings for [mhkv](https://github.com/mhayes853/mhkv),
built on [`mhkv-core`](../mhkv-core) and a Node-API (N-API v8) native bridge over
`libswiftmmkv`.

## Installation & building

Build from a checkout of this repository (requires Swift 6.3+, a C11 compiler, and zlib headers on
Linux):

```sh
cd typescript
npm install
npm run build --workspace=mhkv-core
npm run build --workspace=node-mhkv
```

Set `SWIFTMMKV_LIB_DIR` to a directory containing a prebuilt `libswiftmmkv.{so,dylib}` and
`swiftmmkv.h` to build the Node-API addon without invoking Swift.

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

const username = store.getString('username'); // 'blob'
const settingsKey = Key.json<{ theme: string }>('settings');
const settings = store.get(settingsKey);      // { theme: 'dark' }
```

## Custom library loading

```ts
import { createMHKV, loadNodeBackend } from 'node-mhkv';

const client = createMHKV(loadNodeBackend({ libraryPath: '/custom/path/libswiftmmkv.so' }));
```

## Thread safety

`MMKVStore` is safe to use across Node `worker_threads` (each worker loads the backend in its own
environment and opens handles over the same store files). Cross-thread change, log, and integrity
callbacks copy C-owned buffers synchronously before hopping onto the subscriber's JS event loop via
`napi_threadsafe_function`.
