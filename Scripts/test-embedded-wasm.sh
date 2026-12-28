#!/usr/bin/env bash
# Builds SmokeTests' EmbeddedSmoke with Embedded Swift for WebAssembly, and runs it under Wasmtime.
#
# Usage: Scripts/test-embedded-wasm.sh <swift-sdk>
#
# Both configurations are built, because the compiler rejects different things in each.
set -euo pipefail
cd "$(dirname "$0")/.."

sdk="${1:?name an installed Swift SDK for Embedded Swift on WebAssembly}"
temporary="$(mktemp -d)"
trap 'rm -rf "$temporary"' EXIT

test_configuration() {
  local build=(
    --package-path SmokeTests --scratch-path "SmokeTests/.build/$1"
    --swift-sdk "$sdk" --configuration "$1" --product EmbeddedSmoke
  )
  swift build "${build[@]}"
  mkdir "$temporary/$1"
  wasmtime run --dir "$temporary/$1::/tmp" --env TMPDIR=/tmp \
    "$(swift build "${build[@]}" --show-bin-path)/EmbeddedSmoke.wasm"
}

test_configuration debug &
debug=$!
test_configuration release &
release=$!
wait "$debug"
wait "$release"
