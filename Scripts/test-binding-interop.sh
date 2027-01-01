#!/usr/bin/env bash
# Tests that this package and a binding read the stores the other wrote, which BINDINGS.md asks of
# every binding.
#
# Usage: Scripts/test-binding-interop.sh <store>[,<store>...] <command>...
#
# The command runs the binding's tests, in the current directory. They read the stores that Swift
# wrote to MHKV_INTEROP_DIRECTORY, and write the named ones there for Swift to read.
# BindingInteropTests.swift says what is in them.
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "Usage: $0 <store>[,<store>...] <command>..." >&2
  exit 2
fi
root="$(cd "$(dirname "$0")/.." && pwd)"
stores="$1"
shift

MHKV_INTEROP_DIRECTORY="$(mktemp -d)"
export MHKV_INTEROP_DIRECTORY
trap 'rm -rf "$MHKV_INTEROP_DIRECTORY"' EXIT

swift test --package-path "$root" --filter BindingInteropTests
"$@"
MHKV_INTEROP_BINDING_STORES="$stores" \
  swift test --package-path "$root" --filter BindingInteropTests
