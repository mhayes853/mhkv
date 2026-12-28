#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/Support/case.sh"

for action in list disable; do
  echo "  Expired key, then $action"
  probe expiry "$work/source" writer "$action"
  verify_snapshot expiry "$action"
done
