#!/usr/bin/env bash
# Keep the original direct invocation working.
exec "$(dirname "$0")/CrashRecovery/rewrite.sh" "$@"
