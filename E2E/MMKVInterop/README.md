# MMKV interop

An Expo app that links [react-native-mmkv](https://github.com/mrousavy/react-native-mmkv) and a
native module built on this package, then checks that the two agree about the same store files.
It is the situation the package exists for: an app that is part React Native and part native,
with two copies of MMKV in one process.

On launch the app runs the checks in `checks.ts`. Each one opens a store from JavaScript through
react-native-mmkv and from native code through mhkv, both in multi-process mode, and
covers one of:

- values written on one side and read on the other, for strings, numbers, Booleans, and bytes
- overwrites and removals
- interleaved read-modify-writes, which lose updates if either copy serves stale contents
- values large enough to grow the file
- an encrypted store
- mhkv's change listeners noticing JavaScript's writes

## Running

```sh
npm install
npm run ios
npm run android
```

See [the parent README](../README.md#the-expo-apps) for what these need and do.

## Layout

- `checks.ts`: the checks, written against both APIs.
- `modules/native-mmkv`: a local Expo module that exposes mhkv to JavaScript. Both
  platforms build the package at the root of this repository, so the app always tests the
  working tree.
  - `ios`: a Swift module whose podspec depends on the package through React Native's
    `spm_dependency`.
  - `android`: a Kotlin module that calls a Swift shared library through JNI. The library is the
    package in `android/swift`, which uses mhkv without its `Foundation` trait.
- `scripts`: runs the app on Android. The iOS script is in `../Support/ExpoApp`.
