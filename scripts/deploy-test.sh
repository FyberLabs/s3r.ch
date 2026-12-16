#!/usr/bin/env bash
# Infra selects the version currently published to TEST. Readiness errors remain
# visible in Actions and leave publication and the selected version intact.
set -euo pipefail
[[ "${GITHUB_REF:-}" == refs/heads/master ]]
[[ "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]]
[[ "${IMAGE_DIGEST:-}" =~ ^sha256:[0-9a-f]{64}$ ]]

scope=$(GH_TOKEN="${REFRESH_TOKEN:?}" DISPATCH_REVISION="$GITHUB_SHA" DISPATCH_RUN_ID="$GITHUB_RUN_ID" \
  DISPATCH_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" DISPATCH_CHANNEL_DIGEST="$IMAGE_DIGEST" \
  node scripts/dispatch-static-publish.mjs refresh)
case "$scope" in
  superseded) echo 'A newer TEST publication is serving.' ;;
  web-only) node scripts/verify-deployed-release.mjs https://test.s3r.ch "$GITHUB_SHA" --web-only ;;
  web-and-peer)
    node scripts/verify-deployed-release.mjs https://test.s3r.ch "$GITHUB_SHA"
    node scripts/verify-deployed-release.mjs https://test.s3r.ch/_peer "$GITHUB_SHA"
    ;;
  *) echo 'Unexpected TEST verification scope' >&2; exit 1 ;;
esac
