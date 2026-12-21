#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/Support/case.sh"

for trial in 1 2 3; do
  echo "  Shared writers trial $trial/3"
  root="$work/trial-$trial"
  mkdir "$root"
  "$DURABILITY_PROBE" write "$root" swift &
  swift_pid=$!
  "$DURABILITY_PROBE" write "$root" reference &
  reference_pid=$!

  wait_for_marker "$root/swift.ready" "$swift_pid"
  wait_for_marker "$root/reference.ready" "$reference_pid"
  touch "$root/go"
  wait "$swift_pid" || { echo "Swift writer failed" >&2; exit 1; }
  wait "$reference_pid" || { echo "C++ writer failed" >&2; exit 1; }

  probe validate "$root"
  probe read "$root" shared
  probe reference "$root" shared
done
