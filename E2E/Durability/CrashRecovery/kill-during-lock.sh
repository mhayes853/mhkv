#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../Support/case.sh"

for ((generation=1; generation<=generations; generation++)); do
  # Pick the victim before the contenders start, independently of who runs first.
  victim=$(((seed * 48271 + generation * 16807) % workers))
  echo "  Generation $generation/$generations, killing lock holder $victim"
  start_workers lock "$generation" "$victim"
  wait_for_marker "$signals/held" "${pids[victim]}"
  for ((id=0; id<workers; id++)); do
    if ((id != victim)); then wait_for_marker "$signals/blocked-$id" "${pids[id]}"; fi
  done
  kill_writer "${pids[victim]}"
  finish_workers "$victim"
  verify_snapshot lock "${parameters[@]}"
done
