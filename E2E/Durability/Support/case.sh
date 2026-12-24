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
  probe recover "$work/interrupted" "$@"
  probe validate "$work/interrupted"
  probe read "$work/interrupted" "$@"
  cp "$work/interrupted/store" "$work/interrupted/store.crc" "$work/clean/"
  probe reference "$work/clean" "$@"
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

# Keep the writer's files intact until we have checked the interruption on a frozen copy.
rewrite_generations() {
  local scenario=$1 writer generation checkpoint operation=rewrite fixture=rows
  if [[ $scenario == compact-on-write ]]; then
    operation=compact
    fixture=single-process-rows
  fi
  for ((generation=1; generation<=generations; generation++)); do
    echo "  $scenario $generation/$generations"
    checkpoint="$work/checkpoint-$generation"
    mkdir "$checkpoint"
    "$DURABILITY_PROBE" "$operation" "$work/source" "$checkpoint" "$generation" &
    writer=$!
    wait_for_marker "$checkpoint/flushed" "$writer"
    kill_writer "$writer"

    cp "$work/source/"store{,.crc,.journal} "$work/interrupted/"
    probe "check-$operation" "$work/interrupted" "$checkpoint"
    case "$scenario" in
      partial-rewrite)
        probe partial-rewrite "$work/interrupted" "$checkpoint"
        ;;
      interrupted-recovery)
        "$DURABILITY_PROBE" interrupt-recovery "$work/interrupted" "$checkpoint" &
        writer=$!
        wait_for_marker "$checkpoint/restored" "$writer"
        kill_writer "$writer"
        # The old data is valid again but the journal must still be active.
        probe validate "$work/interrupted"
        cmp "$work/source/store.crc" "$work/interrupted/store.crc"
        cmp "$work/source/store.journal" "$work/interrupted/store.journal"
        ;;
    esac
    recover "$fixture" "$generation"

    # Carry forward exactly what Swift recovered, including any remaining journal.
    rm -rf "$work/source" "$checkpoint"
    mv "$work/interrupted" "$work/source"
    mkdir "$work/interrupted"
  done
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

# A worker opens the store before announcing readiness. No one starts until all are open.
start_workers() {
  local scenario=$1 round=$2 id
  signals="$work/round-$round"
  mkdir "$signals"
  parameters=("$signals" "$workers" "$seed" "$round" "${@:3}")
  pids=()
  for ((id=0; id<workers; id++)); do
    "$DURABILITY_PROBE" "$scenario" "$work/source" "$id" "${parameters[@]}" &
    pids+=("$!")
  done
  for ((id=0; id<workers; id++)); do
    wait_for_marker "$signals/ready-$id" "${pids[id]}"
  done
  touch "$signals/go"
}

finish_workers() {
  local skip=${1:--1} id
  for ((id=0; id<workers; id++)); do
    if ((id == skip)); then continue; fi
    wait "${pids[id]}" || { echo "Worker $id failed" >&2; return 1; }
  done
}
