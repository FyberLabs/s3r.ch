# Verify a site release

Default-branch merges publish an immutable `vX.Y.Z` image and advance `latest`
on both GHCR (`ghcr.io/fyberlabs/s3r.ch`) and ACR
(`<acr-login-server>/s3r.ch`). Merge CI verifies matching digests on both
registries before the job finishes.

Production promotion runs from the default branch against an explicit
`vX.Y.Z` (never `latest`, and promotion does not write `latest`). It checks
both registries, moves the selected pointer and its minor alias, and records
promotion plan and record documents from the owner workflow. Promotion assumes
the `vX.Y.Z` tag already exists on ACR from merge publication and only moves
pointer aliases there. A rollback uses a new higher patch of a previously
qualified image. A `prod` promotion also checks the minor alias before moving
it.

The owner workflow locks an ACR tag named `site-promotion-<pointer>-<version>`
before moving each production pointer. If a run stops after locking the tag,
retry that version to complete the promotion before choosing another version.
Services continue to follow their configured channel.

Use the selected `vX.Y.Z` from the promotion dispatch or registry pointers.
With access to this repository and the image registries, run:

```sh
tag=vX.Y.Z
version=${tag#v}
ghcr=ghcr.io/fyberlabs/s3r.ch
acr=<acr-login-server>/s3r.ch
expected=$(docker buildx imagetools inspect "$ghcr:$tag" --format '{{json .Manifest}}' | jq -er .digest)
acr_version=$(docker buildx imagetools inspect "$acr:$tag" --format '{{json .Manifest}}' | jq -er .digest)
[ "$acr_version" = "$expected" ] || exit 1

for image in "$ghcr" "$acr"; do
  for ref in prod ${version%.*}; do
    digest=$(docker buildx imagetools inspect "$image:$ref" --format '{{json .Manifest}}' | jq -er .digest)
    [ "$digest" = "$expected" ] || exit 1
  done
done
```

For a minor-line promotion, substitute the selected `X.Y` for `prod`. The
digest resolved at pull time is authoritative; there is no GitHub release
manifest on the merge-to-tag path.

The default-branch TEST deployment still deploys the web and peer and
dispatches the TEST Worker. Infra owns the coordinated production web,
peer, and public-pages Worker rollout.

Both workflows use the `production` environment and the dedicated
`S3RCH_RELEASE_CLIENT_ID`. Infra binds that client to the production
environment and authorizes writes only to the s3r.ch ACR repository.