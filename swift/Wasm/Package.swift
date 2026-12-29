// swift-tools-version: 6.3

import PackageDescription

// The C interface as one WebAssembly module, for a host such as JavaScript in a browser. It is a
// package of its own because it is a program, which only links for WebAssembly.
// Scripts/build-c-library.sh builds it, and exports the functions of `mhkv.h` from it.
let package = Package(
  name: "mhkv-wasm",
  platforms: [.macOS(.v13)],
  dependencies: [
    // The C interface does not use Foundation, which Embedded Swift does not have.
    .package(name: "mhkv", path: "../..", traits: [])
  ],
  targets: [
    .executableTarget(
      name: "MHKVWasm",
      dependencies: [.product(name: "MHKVC", package: "mhkv")],
      linkerSettings: [
        // The tables that comparing and hashing a String needs, which nothing links on its own.
        .linkedLibrary("swiftUnicodeDataTables"),
        // The host calls the module's functions for as long as it likes, so the module is one that
        // is initialized once, rather than a program that runs and exits.
        .unsafeFlags(["-Xclang-linker", "-mexec-model=reactor"]),
        // The stack is 128 KB unless this says otherwise, and lies after the module's data, which
        // an overflow would write over. Before the data, an overflow ends the call with a trap.
        .unsafeFlags([
          "-Xlinker", "-z", "-Xlinker", "stack-size=1048576", "-Xlinker", "--stack-first",
          "-Xlinker", "--global-base=1048576"
        ])
      ]
    )
  ]
)
