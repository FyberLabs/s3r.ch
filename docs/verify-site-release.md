# Verify a site version

Infra shows the selected version, Git commit and registry digest before the GitHub production environment review. Compare that digest with the digest in the corresponding merge build summary. The environment-approved job checks the digest again and mirrors it to the separate, version-specific production ACR tag. It rejects a different digest on an existing ACR version. Static publication checks the same reviewed digest.

The following commands inspect the current registry image and its diagnostic revision label.

```bash
set -euo pipefail
tag=${VERSION_TAG:?Set VERSION_TAG to the selected vX.Y.Z}
image=ghcr.io/fyberlabs/s3r.ch
revision=$(gh api "repos/FyberLabs/s3r.ch/commits/$tag" --jq .sha)
digest=$(docker buildx imagetools inspect "$image:$tag" --format '{{.Manifest.Digest}}')
docker buildx imagetools inspect "$image@$digest" --format '{{json .Image}}' |
  jq -e --arg revision "$revision" '(.["linux/amd64"] // .).config.Labels["org.opencontainers.image.revision"] == $revision'
```

Earlier production versions such as v0.1.309 used a bare OCI tag. For those images, inspect `$image:${tag#v}`. The Infra rollout also checks that the tagged commit belongs to the default branch and that the deployed web origin serves the expected revision.
