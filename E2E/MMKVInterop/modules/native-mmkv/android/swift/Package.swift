// swift-tools-version: 6.2

import PackageDescription

// The Swift half of the test app's Android module: a shared library that Kotlin calls through
// JNI. It builds mhkv without the Foundation trait, as an Android app that wants a small
// binary would.
let package = Package(
  name: "NativeMMKVBridge",
  products: [
    .library(name: "NativeMMKVBridge", type: .dynamic, targets: ["NativeMMKVBridge"])
  ],
  dependencies: [
    .package(name: "mhkv", path: "../../../../../..", traits: [])
  ],
  targets: [
    .target(name: "CJNI"),
    .target(
      name: "NativeMMKVBridge",
      dependencies: ["CJNI", .product(name: "MHKV", package: "mhkv")]
    )
  ],
  swiftLanguageModes: [.v6]
)
