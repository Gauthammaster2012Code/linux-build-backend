#!/usr/bin/env bash
# Loads the saved archive into Docker and runs the smoke test with networking disabled.
# Usage: verify/container-smoke.sh WORKDIR
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=../lib/common.sh
source "$here/../lib/common.sh"

work=$(realpath "${1:?usage: container-smoke.sh WORKDIR}")
archive=$work/out/container.tar.gz
tag=$(<"$work/out/container-image.txt")
host=$(read_env_value HOSTNAME "$work/build.env")
[[ $tag =~ ^linxgen/[a-z0-9-]+:[a-z0-9]+$ ]] || die "unexpected image tag"
[[ $host =~ $HOSTNAME_RE ]] || die "invalid hostname"
[[ -s $archive ]] || die "container archive missing"
require_cmd docker

log "loading $archive"
gzip -t "$archive"
# Never satisfy a load with an unrelated image already present on this worker.
if docker image inspect "$tag" >/dev/null 2>&1; then die "attempt tag already exists"; fi
trap 'docker image rm "$tag" >/dev/null 2>&1 || true' EXIT
docker load -i "$archive"
[[ $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$tag") == linux/amd64 ]] || die "unexpected image architecture"
docker run --rm --network none --entrypoint /bin/cat "$tag" /etc/linxgen/build.env |
  cmp - "$work/build.env" || die "loaded image configuration mismatch"
# shellcheck disable=SC2016
docker run --rm --network none --entrypoint /usr/bin/dpkg-query "$tag" -W -f='${Package}\t${Version}\t${Architecture}\t${db:Status-Status}\n' |
  awk -F '\t' '$4 == "installed" {print $1 "\t" $2 "\t" $3}' |
  cmp - "$work/out/container-packages.tsv" || die "loaded image package inventory mismatch"
output=$(docker run --rm --network none --hostname "$host" --entrypoint /usr/local/lib/linxgen/smoke.sh "$tag" 2>&1) || {
  printf '%s\n' "$output"
  die "container smoke test failed"
}
printf '%s\n' "$output"
grep -q '^LINXGEN-SMOKE-OK' <<<"$output" || die "smoke test did not report success"
log "container smoke test passed"
