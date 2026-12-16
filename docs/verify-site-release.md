# Verify a site version

For the version selected for rollout, compare the release Git tag's commit with the revision label on the versioned GHCR image. Inspect the manifest digest first so both reads refer to the same published image.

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
