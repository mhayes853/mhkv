#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../Support/case.sh"

# Check each phase before the next can erase evidence of a lost write. In phase two,
# all workers open the old store before one clears it and the others must see the clear.
for round in 1 2; do
  echo "  Persistence phase $round/2"
  start_workers persistence "$round" "$operations"
  finish_workers
  verify_snapshot persistence "${parameters[@]}"
done
