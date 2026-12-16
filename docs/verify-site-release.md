# Verify a site release

Default-branch merges publish an immutable `vX.Y.Z` image to GHCR and ACR.
Production promotion runs from the default branch against an explicit
`vX.Y.Z` (never `latest`, and promotion does not write `latest`). It checks
both registries, moves the selected pointer and its minor alias, and records
attested promotion plan and record documents from the owner workflow. A
rollback uses a new higher patch of a previously qualified image. A `prod`
promotion also checks the minor alias before moving it.

The owner workflow locks an ACR tag named `site-promotion-<pointer>-<version>`
before moving each production pointer. If a run stops after locking the tag,
retry that version to complete the promotion before choosing another version.
Services continue to follow their configured channel.

Use the selected `vX.Y.Z` from the promotion dispatch or registry pointers.
With access to this repository and the image registries, run:

```sh
tag=vX.Y.Z
version=${tag#v}
repo=FyberLabs/s3r.ch
ghcr=ghcr.io/fyberlabs/s3r.ch
acr=<acr-login-server>/s3rch
expected=$(docker buildx imagetools inspect "$ghcr:$version" --format '{{json .Manifest}}' | jq -er .digest)
source=$(docker buildx imagetools inspect "$ghcr:$version" --format '{{json .Image}}' \
  | jq -er '."linux/amd64".config.Labels["org.opencontainers.image.revision"] // .config.Labels["org.opencontainers.image.revision"]')

for image in "$ghcr" "$acr"; do
  for ref in "$version" prod; do
    digest=$(docker buildx imagetools inspect "$image:$ref" --format '{{json .Manifest}}' | jq -er .digest)
    [ "$digest" = "$expected" ] || exit 1
  done
done

gh api "$repo/actions/workflows/deploy.yml/runs?branch=master&head_sha=$source&status=completed&per_page=5" \
  --jq '.workflow_runs[] | select(.conclusion=="success") | .id' | head -1
```

For a minor-line promotion, substitute the selected `X.Y` for `prod`. The
digest resolved at pull time is authoritative; there is no GitHub release
manifest on the merge-to-tag path.

The default-branch TEST deployment still deploys the web and peer and
dispatches the TEST Worker. Infra owns the coordinated production web,
peer, and public-pages Worker rollout.

Both workflows use the release environment and the dedicated
S3RCH_RELEASE_CLIENT_ID. Infra binds that client to the release
environment and authorizes writes only to the s3r.ch ACR repository.