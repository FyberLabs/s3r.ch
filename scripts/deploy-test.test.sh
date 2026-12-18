#!/usr/bin/env bash
set -euo pipefail
export GITHUB_REF=refs/heads/master GITHUB_SHA=$(printf '%040d' 1)
export IMAGE_DIGEST=sha256:$(printf '%064d' 1) REFRESH_TOKEN=fixture GITHUB_RUN_ID=1 GITHUB_RUN_ATTEMPT=1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export CALLS="$tmp/calls"
node() {
  echo "$*" >> "$CALLS"
  if [[ "$1" == scripts/dispatch-static-publish.mjs ]]; then echo web-only; else return 3; fi
}
docker() { echo 'unexpected registry mutation' >> "$CALLS"; return 1; }
export -f node docker
status=0
bash scripts/deploy-test.sh || status=$?
[[ "$status" == 3 ]]
[[ $(wc -l < "$CALLS") == 2 ]]
grep -Fx 'scripts/dispatch-static-publish.mjs refresh' "$CALLS"
grep -Fx "scripts/verify-deployed-release.mjs https://test.s3r.ch $GITHUB_SHA --web-only" "$CALLS"
