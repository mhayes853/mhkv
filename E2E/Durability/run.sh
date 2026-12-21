#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

ci=(overwrite lost-append release-sync rewrite)
all=("${ci[@]}" writers)
usage() {
  echo 'Usage: run.sh [--list | --all | CASE ...] [--repeat N]' >&2
  exit 2
}

if [[ ${1:-} == --list ]]; then
  [[ $# == 1 ]] || usage
  printf '%s\n' "${all[@]}"
  exit 0
fi

repeat=1
selected=()
include_all=0
while (($#)); do
  case "$1" in
    --all) include_all=1 ;;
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
if ((include_all)); then
  ((${#selected[@]} == 0)) || usage
  selected=("${all[@]}")
elif ((${#selected[@]} == 0)); then
  selected=("${ci[@]}")
fi

# Exercise the optimized libraries without enabling access to their internals.
swift build -c release --product DurabilityProbe
DURABILITY_PROBE="$(swift build -c release --show-bin-path)/DurabilityProbe"
export DURABILITY_PROBE
for ((trial=1; trial<=repeat; trial++)); do
  for name in "${selected[@]}"; do
    echo "RUN  $name ($trial/$repeat)"
    "./$name.sh" || { echo "FAIL $name ($trial/$repeat)" >&2; exit 1; }
    echo "PASS $name ($trial/$repeat)"
  done
done
