# mhkv-core

Shared, zero-dependency TypeScript core API and raw backend contract for
[mhkv](https://github.com/mhayes853/mhkv).

## Architecture

`mhkv-core` defines:

- `mhkv-core/raw`: the `MHKVRaw` backend interface mirroring
  [`swiftmmkv.h`](../../../swift/Sources/CSwiftMMKV/include/swiftmmkv.h) one-to-one, plus all C constants
  and ABI version validation (`assertBackendCompatible`).
- `mhkv-core`: the idiomatic TypeScript API (`MMKVStore`, `MMKVDirectory`, `Key`, `Expiry`,
  `MMKVError`, `createMHKV`), which is also a drop-in superset of `react-native-mmkv` v4.
- `mhkv-core/react`: optional React hooks built on `useSyncExternalStore` (`react` is an
  optional peer dependency).

Concrete backends implement `MHKVRaw` and re-export the bound API:

- [`node-mhkv`](../node-mhkv) — Node.js, Bun, and Deno (Node-API)
- [`react-native-mhkv`](../react-native-mhkv) — React Native on iOS and Android (C++ JSI)

Shared libraries and application logic can depend solely on `mhkv-core` and accept an
`MMKVStore` or `MHKVClient` from whichever backend the app uses.

```ts
import { Key, type MMKVStore } from 'mhkv-core';

export const themeKey = Key.string('theme', { default: 'system' });

export function toggleTheme(store: MMKVStore): string {
  let next = 'dark';
  store.update(themeKey, (cur) => {
    next = cur === 'dark' ? 'light' : 'dark';
    return next;
  });
  return next;
}
```
