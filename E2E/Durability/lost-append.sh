#!/usr/bin/env bash
source "$(dirname "$0")/Support/case.sh"

# Only metadata from the third write reaches the disposable store.
probe lost-append "$work/source" "$work/interrupted"
recover pair
