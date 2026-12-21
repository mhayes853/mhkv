# Sourced by each case. A direct invocation goes through the same build as the suite.
set -euo pipefail
if [[ -z ${DURABILITY_PROBE:-} ]]; then
  exec "$(dirname "$0")/run.sh" "$(basename "$0" .sh)" "$@"
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/mmkv-durability.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/source" "$work/interrupted" "$work/clean"

probe() {
  "$DURABILITY_PROBE" "$@" || { echo "Failed during $1" >&2; return 1; }
}

# Separate processes prevent an engine's instance cache from serving the verification reads.
recover() {
  probe recover "$work/interrupted" "$1"
  probe validate "$work/interrupted"
  cp "$work/interrupted/store" "$work/interrupted/store.crc" "$work/clean/"
  probe reference "$work/clean" "$1"
}
