#!/usr/bin/env bash
# Runs in a fresh container from the pinned digest. No host mounts or secrets.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
plan=/tmp/linxgen-plan
flags=(-q -y --no-remove)
[[ $(<"$plan/recommends") == true ]] || flags+=(--no-install-recommends)
mapfile -t packages <"$plan/packages.list"
rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*
install -m 0644 "$plan/system.sources" /etc/apt/sources.list.d/system.sources
start=$SECONDS
apt-get update -q -o APT::Update::Error-Mode=any -o Acquire::Retries=2 ||
  { echo "Repository refresh failed. Check the official mirror and retry." >&2; exit 1; }
mkdir -p /usr/share/linxgen
sha256sum /var/lib/apt/lists/*InRelease >/usr/share/linxgen/releases.tsv
apt-get install -s "${flags[@]}" -- "${packages[@]}" >"$plan/simulation" ||
  { echo "APT could not resolve the package list on amd64. Remove conflicting or unavailable packages." >&2; exit 1; }
printf 'resolveSeconds\t%s\n' "$((SECONDS-start))" >/tmp/linxgen-timings
if [[ -f $plan/candidate ]] && cmp -s "$plan/candidate" /usr/share/linxgen/releases.tsv; then
  printf 'cacheHit\t1\ninstallSeconds\t0\ndownloadSeconds\t0\n' >>/tmp/linxgen-timings
  exit 0
fi
start=$SECONDS
apt-get install --download-only "${flags[@]}" -- "${packages[@]}"
printf 'downloadSeconds\t%s\n' "$((SECONDS-start))" >>/tmp/linxgen-timings
start=$SECONDS
apt-get install --no-download "${flags[@]}" -- "${packages[@]}"
apt-get clean
rm -rf /var/lib/apt/lists/* "$plan"
printf 'cacheHit\t0\ninstallSeconds\t%s\n' "$((SECONDS-start))" >>/tmp/linxgen-timings
