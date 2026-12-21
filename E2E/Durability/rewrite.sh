#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/Support/case.sh"

# Start the binary directly so $! identifies the writer, without an intervening shell.
"$DURABILITY_PROBE" rewrite "$work/source" "$work" &
writer=$!
wait_for_marker "$work/flushed" "$writer"
kill_writer "$writer"

# Verify the frozen files before letting a writable reader touch them.
cp "$work/source/"store{,.crc,.journal} "$work/interrupted/"
probe check-rewrite "$work/interrupted" "$work"
recover rows
