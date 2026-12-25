#!/usr/bin/env bash
# Only the final, uncached stage receives build settings.
set -euo pipefail
ctx=/tmp/linxgen
bash "$ctx/configure.sh" "$ctx/build.env" container
install -D -m 0755 "$ctx/smoke.sh" /usr/local/lib/linxgen/smoke.sh
install -D -m 0644 "$ctx/requested.list" /etc/linxgen/requested.list
install -D -m 0644 "$ctx/build.env" /etc/linxgen/build.env
dpkg-query -W -f='${Package}\t${Version}\t${Architecture}\t${db:Status-Status}\n' |
  awk -F '\t' '$4 == "installed" {print $1 "\t" $2 "\t" $3}' >/usr/share/linxgen/packages.tsv
rm -rf "$ctx" /tmp/linxgen-timings
