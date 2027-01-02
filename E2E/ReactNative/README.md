# react-native-mhkv E2E

End-to-end Expo / React Native test app exercising [`react-native-mhkv`](../../typescript/packages/react-native-mhkv)
on iOS and Android (alongside the Swift↔`react-native-mmkv` interop app in [`MMKVInterop`](../MMKVInterop)).

## Checks covered

- Drop-in `react-native-mmkv` v4 API (`createMMKV`, `set`, `getString`/`getNumber`/`getBoolean`/`getBuffer`, `getAllKeys`, `addOnValueChangedListener`, `existsMMKV`, `deleteMMKV`)
- All `mhkv.h` primitive types including `bigint` `int64`/`uint64` and `string[]`
- Typed keys, `Key.json` with Standard Schema validation, and atomic `update()`
- Zod, Valibot and Effect schemas as keys, and objects stored with a key for each field
- Zustand live typed stores, batched updates, removal and synchronous persist hydration over JSI
- Jotai JSON storage, locked typed updates and snapshots over JSI
- Effect snapshots, synchronous atoms and Reactivity invalidation from one batch
- `withExclusiveLock()` batching and `close()`-inside-lock safety
- Encryption, `rekey`, expiry, `backUp`, and `restore`
- React hooks (`useMMKVString`, `useMMKVKey`) updating synchronously via `useSyncExternalStore`

Those that a browser also passes are in [`Support/Checks`](../Support/Checks), and the rest in
[`checks.ts`](checks.ts).

## Running

The app links the packages of the TypeScript workspace, so build them first. `metro.config.js`
has them use the app's own copies of React, Jotai and their other dependencies, so that there is
one of each.

```sh
cd typescript
npm ci
npm run build
cd ../E2E/ReactNative
npm install
npm run ios
npm run android
```

See [the parent README](../README.md#the-expo-apps) for what these need and do.
