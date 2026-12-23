#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../Support/case.sh"

for ((generation=1; generation<=generations; generation++)); do
  echo "  Interrupted rewrite $generation/$generations"
  checkpoint="$work/checkpoint-$generation"
  mkdir "$checkpoint"
  "$DURABILITY_PROBE" rewrite "$work/source" "$checkpoint" "$generation" &
  writer=$!
  wait_for_marker "$checkpoint/flushed" "$writer"
  kill_writer "$writer"

  # Verify the frozen files before letting a writable reader touch them.
  cp "$work/source/"store{,.crc,.journal} "$work/interrupted/"
  probe check-rewrite "$work/interrupted" "$checkpoint"
  recover rows "$generation"

  # Carry forward exactly what Swift recovered, including any remaining journal.
  rm -rf "$work/source" "$checkpoint"
  mv "$work/interrupted" "$work/source"
  mkdir "$work/interrupted"
done
