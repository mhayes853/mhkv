#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

ci=(
  overwrite lost-append release-sync stale-journal expiry
  CrashRecovery/{rewrite,compact-on-write,interrupted-recovery,partial-rewrite}
  CrashRecovery/{kill-after-sync,kill-after-overwrite,kill-after-remove,kill-after-clear,kill-during-lock}
  Chaos/{persistence,counters,transfers}
)
all=("${ci[@]}" writers)
usage() {
  echo 'Usage: run.sh [--list | --all | CASE ...] [--repeat N] [--generations N] [--workers N] [--seed N] [--operations N] [--extended]' >&2
  exit 2
}
# number VARIABLE VALUE MIN MAX
number() {
  [[ $2 =~ ^(0|[1-9][0-9]{0,8})$ ]] && (($2 >= $3 && $2 <= $4)) || usage
  printf -v "$1" %s "$2"
}

if [[ ${1:-} == --list ]]; then
  [[ $# == 1 ]] || usage
  printf '%s\n' "${all[@]##*/}"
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
    --workers) number workers "${2:-}" 2 16; shift ;;
    --operations) number operations "${2:-}" 2 100000; shift ;;
    --generations) number generations "${2:-}" 1 999; shift ;;
    --seed) number seed "${2:-}" 0 999999999; shift ;;
    --repeat) number repeat "${2:-}" 1 999999; shift ;;
    *)
      script=
      for candidate in "${all[@]}"; do
        if [[ ${candidate##*/} == "$1" ]]; then script=$candidate; break; fi
      done
      if [[ -z $script ]]; then echo "Unknown test: $1" >&2; usage; fi
      selected+=("$script") ;;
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
  for script in "${selected[@]}"; do
    name=${script##*/}
    echo "RUN  $name ($trial/$repeat)"
    "./$script.sh" || { echo "FAIL $name ($trial/$repeat)" >&2; exit 1; }
    echo "PASS $name ($trial/$repeat)"
  done
done
