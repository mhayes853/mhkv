#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../Support/case.sh"

probe initialize-accounts "$work/source"
start_workers transfers 1 "$operations"
"$DURABILITY_PROBE" transfers "$work/source" observer "${parameters[@]}" &
observer=$!
finish_workers
wait "$observer" || { echo 'Balance observer failed' >&2; exit 1; }
verify_snapshot transfers "${parameters[@]}"
