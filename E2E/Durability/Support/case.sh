# Sourced by each case. A direct invocation goes through the same build as the suite.
if [[ -z ${DURABILITY_PROBE:-} ]]; then
  exec "$(dirname "${BASH_SOURCE[0]}")/../run.sh" "$(basename "$0" .sh)" "$@"
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/mmkv-durability.XXXXXXXX")
cleanup() {
  local pid
  for pid in $(jobs -pr); do
    kill -KILL "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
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

wait_for_marker() {
  local deadline=$((SECONDS + 30))
  until [[ -f $1 ]]; do
    if ! kill -0 "$2" 2>/dev/null || ((SECONDS >= deadline)); then
      echo "Child $2 exited or timed out waiting for ${1##*/}" >&2
      return 1
    fi
    sleep 0.01
  done
}

kill_writer() {
  local writer=$1 status
  kill -KILL "$writer"
  status=0
  wait "$writer" 2>/dev/null || status=$?
  if [[ $status != 137 ]]; then
    echo "Expected SIGKILL (137), got $status" >&2
    exit 1
  fi
}

# Swift always checks the original files before a fresh read-only C++ process sees the pair.
verify_snapshot() {
  local scenario=$1
  shift
  probe "$scenario" "$work/source" swift "$@"
  cp "$work/source/"store{,.crc} "$work/clean/"
  probe "$scenario" "$work/clean" reference "$@"
}

checkpoint_generations() {
  local kind=$1 generation writer
  for ((generation=1; generation<=generations; generation++)); do
    echo "  Checkpoint $generation/$generations"
    "$DURABILITY_PROBE" checkpoint "$work/source" writer "$kind" "$generation" &
    writer=$!
    wait_for_marker "$work/source/synced-$generation" "$writer"
    kill_writer "$writer"
    verify_snapshot checkpoint "$kind" "$generation"
  done
}
