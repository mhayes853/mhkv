// swift-tools-version: 6.3

import PackageDescription

// Only the test driver links both engines. Neither shipping package depends on this suite.
let package = Package(
  name: "Durability",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(name: "swift-mmkv", path: "../.."),
    .package(name: "swift-mmkv-reference", path: "../../Reference")
  ],
  targets: [
    .executableTarget(
      name: "DurabilityProbe",
      dependencies: [
        .product(name: "SwiftMMKV", package: "swift-mmkv"),
        .product(name: "MMKVReference", package: "swift-mmkv-reference")
      ],
      path: "Support/Probe",
      swiftSettings: [.enableExperimentalFeature("Lifetimes")]
    )
  ]
)
