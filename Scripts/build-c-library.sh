#!/usr/bin/env bash
# Builds the C interface as one library for a binding in another language, and prints its path.
#
# Usage: Scripts/build-c-library.sh [--static | --wasm] [--output <directory>]
#
# The directory, .build/c-library by default, receives mhkv.h and one of
#   libmhkv.so or libmhkv.dylib   a shared library, to load at run time
#   libmhkv.a                     with --static, to link into the binding's binary
#   mhkv.wasm                     with --wasm, a module for a WebAssembly host such as a browser
#
# The library is built for release and without Foundation, which the C interface does not use.
# No Linux has the Swift runtime, so on Linux the library carries it. Linking it also needs
#   Linux   m, pthread and dl, and stdc++, which the Swift runtime is written against
#   macOS   the Swift runtime of the system in /usr/lib/swift
# which a shared library asks for by itself, and a static one leaves to whoever links it.
#
# The module is built with Embedded Swift, and carries what it needs of the Swift runtime. It exports
# every function of mhkv.h, malloc and free, and the callbacks of swift/Wasm. Its host has to save
# everything that a call writes at once or not at all, which backups rely on. It needs a Swift
# toolchain and its Swift SDK for WebAssembly, in version 6.3.2 or later. Set SWIFT to use a
# toolchain other than the default one, and SWIFT_SDK to use another Swift SDK than the one of the
# toolchain's version, such as swift-6.3.2-RELEASE_wasm-embedded.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
kind=shared
output="$root/.build/c-library"
while [ $# -gt 0 ]; do
  case "$1" in
    --static) kind=static ;;
    --wasm) kind=wasm ;;
    --output) output="$2"; shift ;;
    *) echo "Usage: $0 [--static | --wasm] [--output <directory>]" >&2; exit 2 ;;
  esac
  shift
done

header="$root/swift/Sources/CMHKV/include/mhkv.h"
if [ "$kind" = wasm ]; then
  swift="${SWIFT:-swift}"
  version="$("$swift" --version 2>&1 | sed -n 's/.*(swift-\(.*\)-RELEASE).*/\1/p')"
  if [ -z "${SWIFT_SDK:-}" ] && [ -z "$version" ]; then
    echo "Set SWIFT_SDK, because the toolchain is not a release that names its Swift SDK." >&2
    exit 1
  fi
  arguments=(
    --package-path "$root/swift/Wasm" --scratch-path "$root/.build/wasm-library-build"
    --configuration release
    --swift-sdk "${SWIFT_SDK:-swift-$version-RELEASE_wasm-embedded}"
    # A host such as a browser saves what a call writes in one transaction, so that a backup is just
    # written in place.
    -Xswiftc -DMHKV_HOST_SAVES_ATOMICALLY
    # Names that only a debugger reads are most of the module's size.
    -Xlinker --strip-all
  )
  # A declaration is a name followed by its parameter list. Linking fails if one is not implemented.
  for function in malloc free \
    $(grep -v '^ *//' "$header" | grep -oE 'mhkv_[a-z0-9_]+\(' | tr -d '(' | sort -u); do
    arguments+=(-Xlinker "--export=$function")
  done
  "$swift" build "${arguments[@]}" --product MHKVWasm >&2
  mkdir -p "$output"
  cp "$header" "$output/mhkv.h"
  cp "$("$swift" build "${arguments[@]}" --show-bin-path)/MHKVWasm.wasm" "$output/mhkv.wasm"
  echo "$output/mhkv.wasm"
  exit
fi

system="$(uname -s)"
if [ "$kind" = static ]; then product=MHKVCStatic; else product=MHKVCDynamic; fi
arguments=(
  --package-path "$root" --scratch-path "$root/.build/c-library-build"
  --configuration release --disable-default-traits
)
if [ "$kind" = shared ] && [ "$system" = Linux ]; then
  # The name is recorded in whatever links the library, which looks for it under that name.
  arguments+=(-Xswiftc -static-stdlib -Xlinker -soname=libmhkv.so)
fi

swift build "${arguments[@]}" --product "$product" >&2
built="$(swift build "${arguments[@]}" --show-bin-path)"

mkdir -p "$output"
cp "$header" "$output/mhkv.h"

if [ "$kind" = shared ] && [ "$system" = Darwin ]; then
  library="$output/libmhkv.dylib"
  cp "$built/lib$product.dylib" "$library"
  install_name_tool -id @rpath/libmhkv.dylib "$library"
elif [ "$kind" = shared ]; then
  library="$output/libmhkv.so"
  cp "$built/lib$product.so" "$library"
  # Half of the library is symbols that nothing looks up by name.
  if command -v strip >/dev/null; then strip --strip-unneeded "$library"; fi
elif [ "$system" = Linux ]; then
  library="$output/libmhkv.a"
  # The archive of the package holds none of the Swift runtime, so the parts of it that the
  # package uses are added. The package becomes one object first, together with the object
  # that registers a binary's Swift metadata: nothing refers to that one by name, so a linker
  # would leave it out of the binary if it were a member of its own.
  resources="$(swiftc -print-target-info | sed -n 's/.*"runtimeResourcePath": "\(.*\)".*/\1/p')"
  runtime="${resources}_static/linux"
  "${LD:-ld}" -r -o "$built/mhkv.o" \
    --whole-archive "$built/lib$product.a" --no-whole-archive "$runtime/$(uname -m)/swiftrt.o"
  {
    echo "create $library"
    echo "addmod $built/mhkv.o"
    for name in swiftObservation swiftSynchronization swift_Concurrency swiftGlibc swiftCore \
      dispatch BlocksRuntime; do
      echo "addlib $runtime/lib$name.a"
    done
    echo save
    echo end
  } | "${AR:-ar}" -M
else
  library="$output/libmhkv.a"
  cp "$built/lib$product.a" "$library"
fi

echo "$library"
