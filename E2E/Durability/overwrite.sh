#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/Support/case.sh"

# Keep the metadata from the checkpoint and the data from the subsequent overwrite.
probe overwrite "$work/source" "$work/interrupted"
recover single
