# End-to-end tests

Tests of the store and of its bindings in other languages from the outside: apps that run on a
device, on a simulator or in a browser, and processes that are killed while they write. The unit
tests of each package stay beside its code.

| Suite | What it checks | Runs on | In CI |
|---|---|---|---|
| [`Durability`](Durability/README.md) | Stores survive killed processes and concurrent writers, and MMKV's C++ core reads the result | macOS, Linux | Yes |
| [`MMKVInterop`](MMKVInterop/README.md) | An app's Swift code and [react-native-mmkv](https://github.com/mrousavy/react-native-mmkv) agree about the same files | iOS, Android | Yes |
| [`ReactNative`](ReactNative/README.md) | The [`react-native-mhkv`](../typescript/packages/react-native-mhkv) binding, and the packages built on it | iOS, Android | Yes |
| [`Browser`](Browser/README.md) | The [`web-mhkv`](../typescript/packages/web-mhkv) binding, on a page and in a worker | Chromium, Firefox, WebKit | Yes |

A new suite gets a directory of its own here, named after what it tests. CI runs the durability
suite in `ci.yml` and the apps in `e2e.yml`, where a pull request only runs them when it changes
something they contain.

## Running

```sh
Durability/run.sh                                    # needs no app or device
(cd MMKVInterop && npm install && npm run ios)       # or: npm run android
(cd ReactNative && npm install && npm run ios)       # build the TypeScript packages first
(cd Browser && npm install && npm test)              # build the TypeScript packages first
```

## The Expo apps

`MMKVInterop` and `ReactNative` are Expo apps that run their checks on launch, show the results on
screen, and report them to the script that started them. The script generates the native project
with `expo prebuild`, makes a release build so that no Metro server is needed, runs it, and exits
non-zero if any check fails. What the two scripts share is in `Support/ExpoApp`. The checks that
`ReactNative` shares with `Browser` are in `Support/Checks`.

- `npm run ios` uses the first iPhone simulator, and `npm run ios -- "iPhone 17"` the one named.
- `npm run android` uses the connected device or running emulator.

Android also builds Swift code, with
[`Scripts/build-android-swift.sh`](../Scripts/build-android-swift.sh). That needs a Swift toolchain
with the matching [Swift SDK for Android](https://www.swift.org/documentation/articles/swift-sdk-for-android-getting-started.html)
and the Android NDK. Set `SWIFT` to use a toolchain other than the default one, and `SWIFT_SDK`
to the name of the Swift SDK to use when more than one for Android is installed. The apps' minimum
Android API level is 28, the level the Swift SDK targets.

The Swift runtime loads `libc++_shared.so`, and can need a newer one than React Native ships: Swift
6.4 needs the one from NDK 30 or later, while Swift 6.3 works with React Native's. The scripts
package the one from the newest NDK installed, so install NDK 30 or later to run the apps with
Swift 6.4.
