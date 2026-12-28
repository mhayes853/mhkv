# Sourced by the run-android.sh of each test app, from the directory of the app.
#
# The app is built as a release APK so that its JavaScript is bundled and no Metro server is
# needed. See Scripts/build-android-swift.sh for the Swift toolchain this needs.
support=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
package=$(node -p 'require("./app.json").expo.android.package')

abi=$(adb shell getprop ro.product.cpu.abi | tr -d '\r')
[ -n "$abi" ] || { echo "No Android device or emulator is connected." >&2; exit 2; }

# The Swift runtime can need a newer libc++ than React Native's. See Scripts/build-android-swift.sh.
export LIBCXX_OUTPUT="$PWD/android/app/src/main/jniLibs/$abi"

prebuild() {
  [ -d node_modules ] || npm install
  npx expo prebuild --platform android
}

install_app() {
  (cd android && ./gradlew assembleRelease "-PreactNativeArchitectures=$abi" --console=plain | tail -n 3)
  adb uninstall "$package" > /dev/null 2>&1 || true
  adb install android/app/build/outputs/apk/release/app-release.apk > /dev/null
}

launch_app() {
  adb shell am start -n "$package/.MainActivity" > /dev/null
}

# report_results COMMAND: runs the command each second until it succeeds, and reports the results
# it printed.
report_results() {
  local results
  for _ in $(seq 1 60); do
    if results=$("$@" 2> /dev/null) && [ -n "$results" ]; then
      node "$support/report.js" /dev/stdin <<< "$results"
      return
    fi
    sleep 1
  done
  echo "The app did not report any results. The last errors on the device:" >&2
  adb logcat -d -t 200 '*:E' >&2
  return 1
}
