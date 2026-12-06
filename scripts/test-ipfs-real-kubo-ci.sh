#!/usr/bin/env bash
# The approved upstream release is used only by the disposable offline fixture.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]]
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 90 \
  --output "$fixture/kubo.tar.gz" \
  https://github.com/ipfs/kubo/releases/download/v0.43.1/kubo_v0.43.1_linux-amd64.tar.gz
printf '%s  %s\n' 3f2bf974ab2a3ec6d997fac7d8cb46f59983a7cddd0b55ef998e6ce379155fb2 "$fixture/kubo.tar.gz" | sha256sum --check --strict
tar -xzf "$fixture/kubo.tar.gz" -C "$fixture" kubo/ipfs
FIXTURE_KUBO="$fixture/kubo/ipfs" node --import tsx scripts/test-ipfs-real-kubo-browser.mjs
