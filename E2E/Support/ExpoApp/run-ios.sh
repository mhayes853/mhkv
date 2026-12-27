#!/usr/bin/env bash
# Builds a test app for the iOS simulator, runs it, and reports the checks it ran.
#
# Usage, from the directory of an app: ../Support/ExpoApp/run-ios.sh [simulator-name]
#
# The app is built in the Release configuration so that its JavaScript is bundled and no Metro
# server is needed.
set -euo pipefail

support=$(cd "$(dirname "$0")" && pwd)
bundle_id=$(node -p 'require("./app.json").expo.ios.bundleIdentifier')

[ -d node_modules ] || npm install
npx expo prebuild --platform ios

if [ -n "${1:-}" ]; then
  udid=$(xcrun simctl list devices available | grep -F "$1 (" | head -1 | grep -oE '[0-9A-F-]{36}')
else
  udid=$(xcrun simctl list devices available | grep -E '^ +iPhone' | head -1 | grep -oE '[0-9A-F-]{36}')
fi
[ -n "$udid" ] || { echo "No matching iOS simulator." >&2; exit 2; }

workspace=$(ls -d ios/*.xcworkspace | head -1)
scheme=$(basename "$workspace" .xcworkspace)
log=ios/build.log
echo "Building the app. The whole log is in $log."
xcodebuild \
  -workspace "$workspace" \
  -scheme "$scheme" \
  -configuration Release \
  -sdk iphonesimulator \
  -destination "id=$udid" \
  -derivedDataPath ios/build \
  CODE_SIGNING_ALLOWED=NO \
  build > "$log" 2>&1 || {
    tail -n 50 "$log"
    grep -E '(^|: )(fatal )?error: ' "$log" | sort -u | head -n 50
    exit 1
  } >&2

xcrun simctl bootstatus "$udid" -b > /dev/null
xcrun simctl uninstall "$udid" "$bundle_id" 2> /dev/null || true
xcrun simctl install "$udid" "ios/build/Build/Products/Release-iphonesimulator/$scheme.app"
xcrun simctl launch "$udid" "$bundle_id" > /dev/null

results="$(xcrun simctl get_app_container "$udid" "$bundle_id" data)/Documents/e2e-results.json"
for _ in $(seq 1 60); do
  [ -f "$results" ] && break
  sleep 1
done
if [ ! -f "$results" ]; then
  echo "The app did not report any results. The last of its log:" >&2
  xcrun simctl spawn "$udid" log show --last 2m --style compact \
    --predicate "process == \"$scheme\"" | tail -n 100 >&2
  exit 1
fi
node "$support/report.js" "$results"
