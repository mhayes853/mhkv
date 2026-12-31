# web-mhkv

Browser bindings for [mhkv](https://github.com/mhayes853/mhkv), built on
[`mhkv-core`](../mhkv-core) and `mhkv.h` as a WebAssembly module of about 280 KB gzipped, which is made
with Embedded Swift. Stores are kept in
[IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API), in the same format as
everywhere else.

It has the same synchronous API as [`node-mhkv`](../node-mhkv) and
[`react-native-mhkv`](../react-native-mhkv), on a page or in a dedicated worker. Only `store.sync()` is
missing, for which there is [`await flush()`](#when-a-write-is-saved).

## Installation & building

Build from a checkout of this repository. That takes Swift 6.3 and its
[SDK for WebAssembly](https://www.swift.org/documentation/articles/wasm-getting-started.html), whose
bundle has the one for Embedded Swift too:

```sh
cd typescript
npm install
npm run build:wasm      # packages/web-mhkv/wasm/mhkv.wasm
npx tsc --build
```

Set `SWIFT` to use another toolchain than the default one, and `SWIFT_SDK` to name another SDK than the
toolchain's own. Set `MHKV_LIB_DIR` to a directory that has a prebuilt `mhkv.wasm` to build without
Swift.

## Quick start

```ts
import { loadMHKV } from 'web-mhkv';

const { createMMKV } = await loadMHKV();
export const storage = createMMKV();
```

Loading is asynchronous, because a browser reads its storage that way. It is needed once, and everything
after it is synchronous:

```ts
import { Expiry, Key } from 'web-mhkv';
import { storage } from './storage';

storage.set('username', 'blob');
storage.setInt64('snowflake', 9007199254740993n);
storage.setJSON('settings', { theme: 'dark' }, { expiry: Expiry.after(3600) });

const settings = Key.json<{ theme: string }>('settings');
storage.get(settings);            // { theme: 'dark' }
storage.getString('username');    // 'blob'
```

`loadMHKV()` returns what the other packages export: `open`, `openTemporary`, `createMMKV`,
`existsMMKV`, `deleteMMKV`, `directory`, `log` and `subscribeToIntegrityFailures`. The hooks for React
are made from it:

```ts
import { createReactHooks } from 'mhkv-core/react';

export const { useMMKVString, useMMKVKey } = createReactHooks(await loadMHKV());
```

The [README of the bindings](../../README.md#core-concepts) covers the API, which works as it describes
apart from what is below.

## When a write is saved

A store lives on the page or worker that loads the package, and in its memory. A write is there when it
returns, so a read after it finds it. The package saves it to IndexedDB by itself, at the end of the turn
of the event loop, or once the save before it has ended. Each save has all of what was written until then
or none of it, so what the next load finds is always something that the stores had.

A tab that dies takes the last few writes with it. Await `flush()` after one that must not be lost. It
resolves once everything written so far is on disk:

```ts
const { createMMKV, flush } = await loadMHKV();
const storage = createMMKV();
storage.set('draft', text);
await flush();
```

- **Leaving a page** right after a write keeps it. WebKit, which Safari is made with, loses what was
  written while the save before it was still running, which takes about 10 ms. Await `flush()` before
  leaving a page that writes all the time.
- **Stores have no `sync()`**, neither in their type nor when the code runs, because a browser cannot
  save while the caller waits. Code for every platform takes an `MMKVStore`, and one that has `sync()` is
  a `SyncableMMKVStore`.
- **A save that fails**, for example because the origin is out of space, does not fail the write, which
  returns `true` and is in memory. The same goes for rekeying, backing up and restoring. `flush()` rejects, and a save
  that nobody awaits is logged to the console. The next write tries again.
- **Every saved store is in memory**, whether or not it is open. A load reads all of them, which takes
  about 10 to 30 ms for 1 MB, and 80 to 120 ms for 10 MB.

## One tab at a time

One page or worker can have the stores loaded. `loadMHKV()` rejects with a `StorageInUseError` in a second
one, after waiting two seconds in case the first is only being reloaded:

```ts
import { loadMHKV, StorageInUseError } from 'web-mhkv';

try {
  mhkv = await loadMHKV();
} catch (error) {
  if (!(error instanceof StorageInUseError)) throw error;
  showMessage('This app is open in another tab.');
}
```

`await close()` saves and closes every store, so that another tab can load them. Give a worker that has
stores of its own another database, with `loadMHKV({ storage: 'worker' })`.

Browsers may delete the data of a site when space is short. Ask them not to with
[`navigator.storage.persist()`](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist).
What is stored in a private window is gone once it is closed.

## Backups

A backup goes to another directory, which is in the same database as the stores. It is saved as any
write is, all of it or none, so await `flush()` before relying on it:

```ts
storage.backUp('/mmkv-backup');
await flush();
migrate(storage);

storage.restore('/mmkv-backup');  // If the migration went wrong
```

- **A backup is gone when the data of the site is.** It is for undoing a change, and not a copy to keep
  elsewhere.
- **It counts as a store does**, in the space that the site uses, and in what each load reads into memory.
  Remove one that is no longer needed with `directory('/mmkv-backup').removeAllStores()`.
- **Replacing a backup writes over it.** If the package fails half way through, for example because the
  tab is out of memory, the old backup can be lost. The store itself is not touched.

## Options

| Option | Default | |
|---|---|---|
| `storage` | `'mhkv'` | The name of the database in IndexedDB that has every store in it |
| `wasm` | The package's | Where `web-mhkv/mhkv.wasm` is, or its bytes, or a `WebAssembly.Module` |

## Bundlers

The package finds its module with `new URL(..., import.meta.url)`, which Vite, webpack 5 and others
follow. Vite's development server only does so for packages that it does not bundle in advance. Leave out `mhkv-core` too, so that there is one copy of it:

```ts
// vite.config.ts
export default defineConfig({
  optimizeDeps: { exclude: ['web-mhkv', 'mhkv-core'] },
});
```

For a bundler that does not find it, give its place:

```ts
import wasm from 'web-mhkv/mhkv.wasm?url';

await loadMHKV({ wasm });
```

A page needs a secure context, which `localhost` is. One with a Content Security Policy has to allow
`'wasm-unsafe-eval'` in `script-src`.

## What each part of the API does in a browser

The concepts are those of [`BINDINGS.md`](../../../BINDINGS.md).

| Concept | In a browser |
|---|---|
| Opening | `open({ directory, mode, ... })`. A directory is a path such as `/mmkv`, in the package's own file system. `createMMKV()` uses `/mmkv` |
| Store lifetime, values, writes, errors, keys, coding, expiry | As in the other packages |
| Exclusive lock | As in the other packages. Only one thread has the store, so it is never waited for |
| Changes and subscriptions | As in the other packages. Listeners run before the write returns, and no change is external |
| Directories and maintenance | As in the other packages, with `await flush()` in place of `sync()` |
| Backup | As in the other packages, to a directory of the same database. See [backups](#backups) |
| Logging and integrity failures | `log` and `subscribeToIntegrityFailures`. Without a handler, messages go to the console |

### What is missing

- **`Mode.MULTI_PROCESS`** throws `invalid-argument`, as WebAssembly has no file locks. `externalChanges`
  has nothing to do.
- **Other threads** cannot use a store. A store that is needed on several belongs in a worker, with
  messages to it.
- **`compaction: 'opportunistic'`** does the same as `'on-demand'`, as there is no thread to do it on.
- **`temporary` stores** are only in memory.

## Tests

```sh
npm test -- packages/web-mhkv    # in typescript/, over an IndexedDB in memory
```

[`test-support/binding`](../../test-support/binding) has the tests that `node-mhkv` passes too, and
[`E2E/Browser`](../../../E2E/Browser) runs the package in browsers.
