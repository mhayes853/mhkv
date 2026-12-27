#!/usr/bin/env bash
# Checks and tests the Blood binding.
#
# Usage: blood/test.sh [--interop]
#
# Builds the static library into mhkv/lib, unless MHKV_SKIP_LIBRARY is set and it is there. With
# --interop, the Swift package writes stores for the tests to read, and reads back what they write.
#
# Needs blood, clang, and what Scripts/build-c-library.sh needs.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
cd "$here"
CC="${CC:-clang}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
libraries=(-Imhkv/lib -Lmhkv/lib -lmhkv -lz)
if [ "$(uname -s)" = Darwin ]; then
  # The oldest macOS the Swift package supports, which Blood would raise to 15.
  export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-13.0}"
  libraries+=(-L/usr/lib/swift)
else
  libraries+=(-lstdc++ -lm -ldl -lpthread -fuse-ld=lld)
fi

if [ -z "${MHKV_SKIP_LIBRARY:-}" ] || [ ! -f mhkv/lib/libmhkv.a ]; then
  "$root/Scripts/build-c-library.sh" --static --output "$here/mhkv/lib"
fi

if [ "${1:-}" = --interop ]; then
  export MHKV_INTEROP_DIRECTORY="${MHKV_INTEROP_DIRECTORY:-$work/interop}"
  mkdir -p "$MHKV_INTEROP_DIRECTORY"
  swift test --package-path "$root" --filter BindingInteropTests
fi

echo "== callbacks.c"
# What the tests start as another process.
"$CC" -std=c11 -O1 mhkv/callbacks_tests.c "${libraries[@]}" -o "$work/writer"
export MHKV_TEST_WRITER="$work/writer"
# The sanitizers find what a test cannot.
check_callbacks() {
  "$CC" -std=c11 -g -O1 -Wall -Wextra -Werror "-fsanitize=$1" mhkv/callbacks_tests.c \
    "${libraries[@]}" -o "$work/callbacks-$1"
  "$work/callbacks-$1"
}
check_callbacks address,undefined & address=$!
check_callbacks thread & thread=$!
wait "$address"
wait "$thread"

echo "== blood"
blood check
# A verdict from an earlier run says nothing about the library or the stores of this one.
BLOOD_NO_VERDICT_CACHE=1 blood test

if [ "${1:-}" = --interop ]; then
  MHKV_INTEROP_BINDING_STORES=written-by-blood \
    swift test --package-path "$root" --filter BindingInteropTests
fi

echo "== example"
blood build example.main -o "$work/example"
if [ "$(uname -s)" = Darwin ]; then
  # macOS has the Swift runtime, so the program may use what macOS has and nothing else.
  if otool -L "$work/example" | tail -n +2 | grep -vE '^[[:space:]]+(/usr/lib|/System/Library)/'; then
    echo "The program needs a library that macOS does not provide." >&2
    exit 1
  fi
  if ! otool -l "$work/example" | grep -q "minos $MACOSX_DEPLOYMENT_TARGET\$"; then
    echo "The program is not built for macOS $MACOSX_DEPLOYMENT_TARGET." >&2
    exit 1
  fi
# With no Swift runtime to find, the program has to carry it.
elif ldd "$work/example" | grep -i swift; then
  echo "The program needs a Swift runtime it does not carry." >&2
  exit 1
fi
MHKV_DIR="$work/stores" "$work/example" | tee "$work/output"
grep -q "^blob 0.75 " "$work/output"
if [ -n "${MHKV_EXAMPLE_OUTPUT:-}" ]; then cp "$work/example" "$MHKV_EXAMPLE_OUTPUT"; fi
