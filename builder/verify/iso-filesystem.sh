#!/usr/bin/env bash
# Examine the filesystem actually shipped, independently of the intermediate chroot.
set -euo pipefail
# shellcheck source=../lib/common.sh
source /builder/lib/common.sh
work=${1:?work directory}
iso=$work/out/linxgen.iso
case $(read_env_value DISTRO_FAMILY "$work/build.env") in
  debian) live=live ;;
  ubuntu) live=casper ;;
  *) die "unsupported live filesystem" ;;
esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
xorriso -abort_on FAILURE -osirrox on -indev "$iso" -extract "/$live/filesystem.squashfs" "$tmp/root.squashfs"
read_live() {
  unsquashfs -cat "$tmp/root.squashfs" "$1"
}
read_live etc/linxgen/build.env | cmp - "$work/build.env" || die "ISO configuration mismatch"
read_live usr/local/lib/linxgen/boot-marker.sh | cmp - /builder/rootfs/boot-marker.sh || die "ISO boot marker mismatch"
read_live var/lib/dpkg/status >"$tmp/status"
# shellcheck disable=SC2016
dpkg-query --admindir="$tmp" -W -f='${Package}\t${Version}\t${Architecture}\t${db:Status-Status}\n' |
  awk -F '\t' '$4 == "installed" {print $1 "\t" $2 "\t" $3}' >"$work/out/iso-packages.tsv"
[[ -s $work/out/iso-packages.tsv ]] || die "No installed packages found inside ISO"
log "Live filesystem verified"
