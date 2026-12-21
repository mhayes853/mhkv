#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/Support/case.sh"

# Start the binary directly so $! identifies the writer, without an intervening shell.
"$DURABILITY_PROBE" rewrite "$work/source" "$work" &
writer=$!
wait_for_marker "$work/flushed" "$writer"
kill -KILL "$writer"
status=0
wait "$writer" 2>/dev/null || status=$?
if [[ $status != 137 ]]; then
  echo "Expected SIGKILL (137), got $status" >&2
  exit 1
fi

# Verify the frozen files before letting a writable reader touch them.
cp "$work/source/"store{,.crc,.journal} "$work/interrupted/"
probe check-rewrite "$work/interrupted" "$work"
recover rows
