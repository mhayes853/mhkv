# react-native-mhkv

React Native (iOS & Android) bindings for [mhkv](https://github.com/mhayes853/mhkv),
built on [`mhkv-core`](../mhkv-core) and a pure C++ JSI TurboModule linking `MHKVC`.

It shares the exact same TypeScript API as [`node-mhkv`](../node-mhkv) and serves as a
drop-in replacement for `react-native-mmkv` v4.

## Drop-in usage (`react-native-mmkv` v4 compatible)

```tsx
import { createMMKV, useMMKVString, useMMKVObject } from 'react-native-mhkv';

export const storage = createMMKV();

storage.set('username', 'blob');
storage.set('volume', 0.8);

export function Profile() {
  const [username, setUsername] = useMMKVString('username');
  const [prefs, setPrefs] = useMMKVObject<{ dark: boolean }>('prefs', storage);
  return null;
}
```

## Full `mhkv` API & React Native helpers

```ts
import {
  appGroupDirectory,
  bindAppStateSuspension,
  defaultDirectory,
  Expiry,
  Key,
  Mode,
  open,
} from 'react-native-mhkv';

const store = open({
  directory: appGroupDirectory('group.com.example.app'),
  mode: Mode.MULTI_PROCESS,
  defaultExpiry: Expiry.after(3600),
});

// Suspend multi-process / app-group stores on iOS backgrounding (0xDEAD10CC safety).
const suspension = bindAppStateSuspension([store]);

const counterKey = Key.int64('counter', { default: 0n });
store.update(counterKey, (n) => n + 1n);
```

## Native build requirements

- **React Native 0.76+** with New Architecture (TurboModules + JSI) enabled.
- **iOS 16+**: autolinked via `react-native-mhkv.podspec`, which links `MHKVC` via
  CocoaPods SwiftPM integration (`spm_dependency`).
- **Android API 28+**: run `android/scripts/build-android-swift.sh <abi>` with the Swift Android
  SDK before running Gradle to build and package `libMHKVCDynamic.so` and its Swift runtime
  libraries into `android/src/main/jniLibs/<abi>`. Do so for each ABI in the app's
  `reactNativeArchitectures` Gradle property, which can only name `arm64-v8a` and `x86_64`.
