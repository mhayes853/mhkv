#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

crashes=(rewrite kill-after-sync kill-after-overwrite kill-after-remove kill-after-clear kill-during-lock)
chaos=(persistence counters transfers)
ci=(overwrite lost-append release-sync "${crashes[@]}" "${chaos[@]}")
all=("${ci[@]}" writers)
usage() {
  echo 'Usage: run.sh [--list | --all | CASE ...] [--repeat N] [--generations N] [--workers N] [--seed N] [--operations N] [--extended]' >&2
  exit 2
}

if [[ ${1:-} == --list ]]; then
  [[ $# == 1 ]] || usage
  printf '%s\n' "${all[@]}"
  exit 0
fi

repeat=1
extended=0
workers= operations= generations= seed=
selected=()
include_all=0
while (($#)); do
  case "$1" in
    --all) include_all=1 ;;
    --extended) extended=1 ;;
    --operations)
      shift
      [[ ${1:-} =~ ^[1-9][0-9]{0,5}$ ]] && (( $1 >= 2 && $1 <= 100000 )) || usage
      operations=$1 ;;
    --workers)
      shift
      [[ ${1:-} =~ ^([2-9]|1[0-6])$ ]] || usage
      workers=$1 ;;
    --seed)
      shift
      [[ ${1:-} =~ ^(0|[1-9][0-9]{0,8})$ ]] || usage
      seed=$1 ;;
    --generations)
      shift
      [[ ${1:-} =~ ^[1-9][0-9]{0,2}$ ]] || usage
      generations=$1 ;;
    --repeat)
      shift
      [[ ${1:-} =~ ^[1-9][0-9]{0,5}$ ]] || usage
      repeat=$1 ;;
    *)
      found=0
      for name in "${all[@]}"; do
        if [[ $name == "$1" ]]; then found=1; break; fi
      done
      if (( !found )); then echo "Unknown test: $1" >&2; usage; fi
      selected+=("$1") ;;
  esac
  shift
done
if ((extended)); then
  workers=${workers:-8}
  operations=${operations:-10000}
  generations=${generations:-100}
  if ((${#selected[@]} == 0)); then include_all=1; fi
else
  workers=${workers:-4}
  operations=${operations:-1000}
  generations=${generations:-3}
  seed=${seed:-12345}
fi
if ((include_all)); then
  ((${#selected[@]} == 0)) || usage
  selected=("${all[@]}")
elif ((${#selected[@]} == 0)); then
  selected=("${ci[@]}")
fi

# Exercise the optimized libraries without enabling access to their internals.
swift build -c release --product DurabilityProbe
DURABILITY_PROBE="$(swift build -c release --show-bin-path)/DurabilityProbe"
export DURABILITY_PROBE generations workers operations
fixed_seed=$seed
for ((trial=1; trial<=repeat; trial++)); do
  export seed=${fixed_seed:-$((RANDOM * 30000 + RANDOM))}
  echo "workers=$workers operations=$operations seed=$seed generations=$generations"
  for name in "${selected[@]}"; do
    echo "RUN  $name ($trial/$repeat)"
    script="./$name.sh"
    if [[ -f "CrashRecovery/$name.sh" ]]; then script="CrashRecovery/$name.sh"; fi
    if [[ -f "Chaos/$name.sh" ]]; then script="Chaos/$name.sh"; fi
    "$script" || { echo "FAIL $name ($trial/$repeat)" >&2; exit 1; }
    echo "PASS $name ($trial/$repeat)"
  done
done
