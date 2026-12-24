#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/Support/case.sh"

probe stale-journal "$work/source" "$work/interrupted"
recover pair
