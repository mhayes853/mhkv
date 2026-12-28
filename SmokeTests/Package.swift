// swift-tools-version: 6.3

import PackageDescription

let package = Package(
  name: "SmokeTests",
  platforms: [.macOS(.v13)],
  dependencies: [.package(name: "mhkv", path: "..", traits: [])],
  targets: [
    .executableTarget(
      name: "EmbeddedSmoke",
      dependencies: [
        .product(name: "MHKV", package: "mhkv"),
        .product(name: "MHKVC", package: "mhkv")
      ],
      swiftSettings: [
        .enableExperimentalFeature("Embedded"),
        .unsafeFlags(["-wmo", "-Osize"])
      ],
      // The tables that comparing and hashing a String needs, which nothing links on its own.
      linkerSettings: [.linkedLibrary("swiftUnicodeDataTables")]
    )
  ],
  swiftLanguageModes: [.v6]
)
