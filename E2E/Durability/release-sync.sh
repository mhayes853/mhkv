#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/Support/case.sh"

# Checkpoint a store whose mappings have already been released.
probe release-sync "$work/source" "$work/interrupted"
recover pair
