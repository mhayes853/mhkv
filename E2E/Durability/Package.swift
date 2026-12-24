// swift-tools-version: 6.3

import PackageDescription

// Only the test driver links both engines. Neither shipping package depends on this suite.
let package = Package(
  name: "Durability",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(name: "mhkv", path: "../.."),
    .package(name: "mhkv-reference", path: "../../Reference")
  ],
  targets: [
    .executableTarget(
      name: "DurabilityProbe",
      dependencies: [
        .product(name: "MHKV", package: "mhkv"),
        .product(name: "MMKVReference", package: "mhkv-reference")
      ],
      path: "Support/Probe"
    )
  ]
)
