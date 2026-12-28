#!/usr/bin/env bash
# Builds MHKVCDynamic for Android and copies it, along with the Swift runtime libraries it
# needs, into android/src/main/jniLibs/<abi>/ so Gradle & CMake can link and package it.
#
# Usage: android/scripts/build-android-swift.sh [arm64-v8a|x86_64]
#
# See Scripts/build-android-swift.sh at the root of the repository for what this needs, and the
# environment variables it reads.
set -euo pipefail

android=$(cd "$(dirname "$0")/.." && pwd -P)
repo_root=$(cd "$android/../../../.." && pwd)
abi="${1:-arm64-v8a}"

"$repo_root/Scripts/build-android-swift.sh" "$abi" MHKVCDynamic "$android/src/main/jniLibs/$abi" \
  --package-path "$repo_root" --disable-default-traits --product MHKVCDynamic

mkdir -p "$android/src/main/cpp/include"
cp "$repo_root/swift/Sources/CMHKV/include/mhkv.h" "$android/src/main/cpp/include/mhkv.h"
