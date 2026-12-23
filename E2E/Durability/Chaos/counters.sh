#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../Support/case.sh"

start_workers counters 1 "$operations"
finish_workers
verify_snapshot counters "${parameters[@]}"
