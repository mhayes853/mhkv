#!/usr/bin/env bash
# Builds the test app for Android, runs it on the connected device or emulator, and reports the
# checks it ran.
#
# Usage: scripts/run-android.sh
set -euo pipefail

cd "$(dirname "$0")/.."
source ../Support/ExpoApp/android.sh
results="/sdcard/Android/data/$package/files/e2e-results.json"

prebuild
../../Scripts/build-android-swift.sh "$abi" NativeMMKVBridge \
  "modules/native-mmkv/android/src/main/jniLibs/$abi" \
  --package-path modules/native-mmkv/android/swift
install_app
# Results from an earlier run can outlive the app that wrote them.
adb shell rm -f "$results"
launch_app
report_results adb shell cat "$results"
