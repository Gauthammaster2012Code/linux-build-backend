#!/usr/bin/env bash
# Builds the container image from the fixed Dockerfile template and saves it as a gzip archive.
# Usage: container/build.sh WORKDIR
# Produces WORKDIR/out/container.tar.gz, container-packages.tsv, container-image.txt.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
builder=$(dirname "$here")
# shellcheck source=../lib/common.sh
source "$builder/lib/common.sh"

work=$(realpath "${1:?usage: build.sh WORKDIR}")
env_file=$work/build.env
family=$(read_env_value DISTRO_FAMILY "$env_file")
base=$(read_env_value BASE_IMAGE "$env_file")
build_id=$(read_env_value BUILD_ID "$env_file")
attempt=$(read_env_value ATTEMPT_ID "$env_file")
host=$(read_env_value HOSTNAME "$env_file")
loc=$(read_env_value LOCALE "$env_file")
[[ $base =~ ^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$ ]] || die "base image must be pinned by digest"
[[ $attempt =~ ^[A-Za-z0-9]{1,64}$ ]] || die "invalid attempt id"
[[ $build_id =~ ^[A-Za-z0-9]{1,64}$ ]] || die "invalid build id"
[[ $host =~ $HOSTNAME_RE ]] || die "invalid hostname"
[[ $loc =~ $LOCALE_RE ]] || die "invalid locale"
validate_package_list "$work/packages.container.list"
validate_package_list "$work/packages.requested.list"
require_cmd docker

[[ $family == debian || $family == ubuntu ]] || die "invalid family"
recommends=$(read_env_value APT_RECOMMENDS "$env_file")
[[ $recommends == true || $recommends == false ]] || die "invalid recommendation policy"
ctx=$work/container-context
rm -rf "$ctx"
plan=$work/container-plan
mkdir -p "$ctx/context" "$work/out"
rm -rf "$plan"
mkdir -m 700 "$plan"
cp "$here/packages.sh" "$plan/"
cp "$builder/sources/$family.sources" "$plan/system.sources"
cp "$work/packages.container.list" "$plan/packages.list"
printf '%s\n' "$recommends" >"$plan/recommends"
timings=$work/out/container-timings.tsv
tag=
worker=
cid=
deps=
cleanup() {
  [[ -z $worker ]] || docker rm -f "$worker" >/dev/null 2>&1 || true
  [[ -z $cid ]] || docker rm "$cid" >/dev/null 2>&1 || true
  [[ -z ${layer_tag:-} ]] || docker image rm "$layer_tag" >/dev/null 2>&1 || true
  [[ -z $deps ]] || docker image rm "$deps" >/dev/null 2>&1 || true
  [[ -z $tag ]] || docker image rm "$tag" >/dev/null 2>&1 || true
  rm -rf "$ctx" "$plan"
}
trap cleanup EXIT

# Single-tenant opt-in. Index entries live in the worker's private directory.
cache=${LINXGEN_PRIVATE_CACHE_DIR:-}
candidate=
key=uncached
if [[ -n $cache ]]; then
  [[ $cache == /* && ! -L $cache ]] || die "cache requires an absolute private directory"
  (umask 077; mkdir -p "$cache")
  [[ $(stat -c %u:%a "$cache") == "$EUID:700" ]] || die "cache must be owned by this worker with mode 0700"
  key=$({
    printf 'linux/amd64\n%s\n' "$base"
    (cd "$plan" && sha256sum packages.sh packages.list system.sources recommends)
    (cd "$here" && sha256sum build.sh)
  } | sha256sum | cut -d' ' -f1)
  require_cmd flock
  exec 9>"$cache/$key.lock"
  flock -w 600 9 || die "package cache lock timeout"
  if [[ -f $cache/$key.id && ! -L $cache/$key.id ]]; then
    candidate=$(<"$cache/$key.id")
    if [[ $candidate =~ ^sha256:[a-f0-9]{64}$ ]] && [[ $(docker image inspect -f '{{index .Config.Labels "io.linxgen.cache-key"}}' "$candidate" 2>/dev/null) == "$key" ]]; then
      cid=$(docker create "$candidate" /bin/true)
      docker cp "$cid:/usr/share/linxgen/releases.tsv" "$plan/candidate"
      docker rm "$cid" >/dev/null
      cid=
    else
      candidate=
    fi
  fi
fi
worker=$(docker create --platform linux/amd64 "$base" /bin/bash /tmp/linxgen-plan/packages.sh)
docker cp "$plan" "$worker:/tmp/linxgen-plan"
docker start -a "$worker"
[[ $(docker inspect -f '{{.State.ExitCode}}' "$worker") == 0 ]] || die "APT package preparation failed"
docker cp "$worker:/tmp/linxgen-timings" "$timings"
docker cp "$worker:/usr/share/linxgen/releases.tsv" "$work/out/container-releases.tsv"
if grep -qx $'cacheHit\t1' "$timings"; then
  log "package layer hit (signed repository metadata unchanged)"
  layer=$candidate
else
  layer=$(docker commit --change "LABEL io.linxgen.cache-key=$key" --change 'CMD ["/bin/bash"]' "$worker")
  deps=$layer
  if [[ -n $cache ]]; then
    printf '%s\n' "$layer" >"$cache/$key.tmp"
    docker tag "$layer" "linxgen-local-cache:$key"
    mv "$cache/$key.tmp" "$cache/$key.id"
    deps=
  fi
fi
docker rm "$worker" >/dev/null
worker=
# Docker needs a local tag for FROM on both legacy and BuildKit workers.
layer_tag="linxgen-deps:${attempt,,}"
docker tag "$layer" "$layer_tag"
cp "$here/Dockerfile" "$ctx/Dockerfile"
cp "$here/install.sh" "$here/smoke.sh" "$builder/rootfs/configure.sh" "$ctx/context/"
cp "$env_file" "$ctx/context/build.env"
cp "$work/packages.requested.list" "$ctx/context/requested.list"

tag="linxgen/$host:$(printf '%s' "$attempt" | tr '[:upper:]' '[:lower:]' | cut -c1-32)"
log "building container image $tag from $base"
# Only x86_64 is supported. Pinning the platform keeps a multi-arch base digest or a non-amd64 Docker host from
# producing an image for another architecture.
docker build \
  --no-cache \
  --platform linux/amd64 \
  --build-arg "BASE_IMAGE=$layer_tag" \
  --build-arg "LINXGEN_BUILD_ID=$build_id" \
  --build-arg "LINXGEN_HOSTNAME=$host" \
  --build-arg "LINXGEN_LOCALE=$loc" \
  -t "$tag" \
  "$ctx"
docker image rm "$layer_tag" >/dev/null
layer_tag=
arch=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$tag")
[[ $arch == linux/amd64 ]] || die "built image is $arch, expected linux/amd64"

cid=$(docker create "$tag")
docker cp "$cid:/usr/share/linxgen/packages.tsv" "$work/out/container-packages.tsv"
docker rm "$cid" >/dev/null

cid=
log "saving image archive"
start=$SECONDS
docker save "$tag" | gzip -n -6 >"$work/out/container.tar.gz"
printf 'exportSeconds\t%s\n' "$((SECONDS-start))" >>"$timings"
printf '%s\n' "$tag" >"$work/out/container-image.txt"
# Remove the local image so the smoke test proves the archive itself loads.
docker image rm "$tag" >/dev/null
tag=
log "container archive: $(du -h "$work/out/container.tar.gz" | cut -f1)"
