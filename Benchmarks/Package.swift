// swift-tools-version: 6.2

import PackageDescription

// Benchmarks the library, and compares it with MMKV's C++ core, which `../Reference` builds. This
// is a package of its own so that neither package-benchmark nor the C++ core ever becomes a
// dependency of the library. Run from this directory with `swift package benchmark`; see
// README.md.
let package = Package(
  name: "mhkv-benchmarks",
  // package-benchmark needs macOS 15.
  platforms: [.macOS(.v15)],
  dependencies: [
    .package(name: "mhkv", path: ".."),
    .package(name: "mhkv-reference", path: "../Reference"),
    .package(url: "https://github.com/ordo-one/package-benchmark", from: "1.9.0")
  ],
  targets: [
    .executableTarget(
      name: "MMKVBenchmarks",
      dependencies: [
        .product(name: "MHKV", package: "mhkv"),
        .product(name: "MMKVReference", package: "mhkv-reference"),
        .product(name: "Benchmark", package: "package-benchmark")
      ],
      path: "Benchmarks/MMKVBenchmarks",
      plugins: [.plugin(name: "BenchmarkPlugin", package: "package-benchmark")]
    ),
    .executableTarget(
      name: "StringWrites",
      dependencies: [.product(name: "MHKV", package: "mhkv")],
      path: "Tools/StringWrites"
    ),
    // Measures memory rather than time, without package-benchmark, so that it also builds for
    // Android. Tools live outside the directory package-benchmark runs every executable in.
    .executableTarget(
      name: "MemoryReport",
      dependencies: [
        .product(name: "MHKV", package: "mhkv"),
        .product(name: "MMKVReference", package: "mhkv-reference"),
        .target(name: "AndroidLibcxxShim", condition: .when(platforms: [.android])),
        .target(name: "GlibcMalloc", condition: .when(platforms: [.linux]))
      ],
      path: "Tools/MemoryReport"
    ),
    .target(name: "AndroidLibcxxShim", path: "Tools/AndroidLibcxxShim"),
    // Swift's Glibc module does not include <malloc.h>, which MemoryReport reads the heap from.
    .target(name: "GlibcMalloc", path: "Tools/GlibcMalloc")
  ],
  swiftLanguageModes: [.v6],
  cxxLanguageStandard: .cxx20
)
