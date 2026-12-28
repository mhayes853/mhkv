#!/usr/bin/env bash
# Builds the test app for Android, runs it on the connected device or emulator, and reports the
# checks it ran.
#
# Usage: scripts/run-android.sh
set -euo pipefail

cd "$(dirname "$0")/.."
source ../Support/ExpoApp/android.sh

# adb cannot read the files of a release build, so the app logs its results, and a last line once
# they are all there.
logged_results() {
  local pid log
  pid=$(adb shell pidof -s "$package" | tr -d '\r')
  [ -n "$pid" ] || return 1
  log=$(adb logcat -d -v raw --pid="$pid" -s ReactNativeJS:I | tr -d '\r')
  grep -qx 'e2e-done' <<< "$log" || return 1
  printf '{"results":[%s]}' "$(sed -n 's/^e2e-result //p' <<< "$log" | paste -sd, -)"
}

prebuild
../../typescript/packages/react-native-mhkv/android/scripts/build-android-swift.sh "$abi"
install_app
launch_app
report_results logged_results
