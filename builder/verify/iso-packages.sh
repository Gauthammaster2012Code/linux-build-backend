#!/usr/bin/env bash
# Runs unprivileged with respect to the host, before the mounted live-build stage.
set -euo pipefail
# shellcheck source=../lib/common.sh
source /builder/lib/common.sh
export LC_ALL=C
[[ $(dpkg --print-architecture) == amd64 ]] || die "ISO package resolution needs an amd64 image"
family=$(read_env_value DISTRO_FAMILY /work/build.env)
case "$family" in debian|ubuntu) ;; *) die "invalid distribution" ;; esac
rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*
install -m 0644 "/builder/sources/$family.sources" /etc/apt/sources.list.d/system.sources
apt-get -o Acquire::Retries=2 -o APT::Update::Error-Mode=any update -q ||
  die "Official $family repositories unavailable or untrusted. Check network and signing keys, then retry."
validate_package_list /work/packages.iso.list
mapfile -t packages </work/packages.iso.list
flags=(-s --no-remove)
[[ $(read_env_value APT_RECOMMENDS /work/build.env) == true ]] || flags+=(--no-install-recommends)
if ! apt-get install "${flags[@]}" -- "${packages[@]}" >/tmp/resolve.log 2>&1; then
  tail -n 40 /tmp/resolve.log >&2
  for name in "${packages[@]}"; do
    if ! apt-cache show "$name" >/dev/null 2>&1; then
      warn "$name is unavailable for $family amd64. Possible related packages:"
      apt-cache pkgnames "${name:0:4}" | LC_ALL=C sort | sed -n '1,5p'
    fi
  done
  die "Cannot resolve the ISO package set. Remove conflicting or unavailable packages and try again."
fi
log "APT resolved the ISO package set for $family amd64"
