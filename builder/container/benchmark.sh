#!/usr/bin/env bash
# Local, isolated Docker integration check. Input is a rendered runner workspace.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source_dir=$(realpath "${1:?usage: benchmark.sh WORKDIR}")
run=$(mktemp -d)
echo "Benchmark files: $run"
export LINXGEN_PRIVATE_CACHE_DIR="$run/cache"
for case_name in cold warm timezone missing; do
  work="$run/$case_name"
  mkdir -p "$work/out"
  cp "$source_dir"/{build.env,packages.container.list,packages.requested.list} "$work/"
  sed -i "s/^ATTEMPT_ID=.*/ATTEMPT_ID=bench$$${case_name}/" "$work/build.env"
  if [[ $case_name == timezone ]]; then
    sed -i 's|^TIMEZONE=.*|TIMEZONE=Asia/Kolkata|' "$work/build.env"
  elif [[ $case_name == missing ]]; then
    printf 'linxgen-deliberately-missing-package\n' >>"$work/packages.container.list"
    if bash "$here/build.sh" "$work" >"$work/log" 2>&1; then
      echo "ERROR: accepted an unavailable package" >&2
      exit 1
    fi
    grep -F 'Unable to locate package linxgen-deliberately-missing-package' "$work/log"
    [[ ! -e $work/out/container.tar.gz ]]
    continue
  fi
  start=$SECONDS
  bash "$here/build.sh" "$work" >"$work/log" 2>&1 || { tail -40 "$work/log"; exit 1; }
  verify=$SECONDS
  bash "$here/../verify/container-smoke.sh" "$work"
  printf '%s build=%s verify=%s total=%s\n' "$case_name" "$((verify-start))" "$((SECONDS-verify))" "$((SECONDS-start))"
  cat "$work/out/container-timings.tsv"
  if [[ $case_name == cold ]]; then
    grep -qx $'cacheHit\t0' "$work/out/container-timings.tsv"
  else
    cmp "$work/out/container-releases.tsv" "$run/cold/out/container-releases.tsv" || { echo "Repository changed. Repeat with stable inputs." >&2; exit 1; }
    grep -qx $'cacheHit\t1' "$work/out/container-timings.tsv"
    cmp "$work/out/container-packages.tsv" "$run/cold/out/container-packages.tsv"
  fi
done
