# Verify a site release

A default-branch qualification retains `test-<source SHA>`. A `vX.Y.Z` tag
publishes the same image as `X.Y.Z` to GHCR and ACR and retains a candidate
prerelease. Production promotion runs
from the default branch against an existing TEST-passed version. It checks both
registries, moves the selected pointer, its minor alias, and `latest`, and appends the
`hypermesh-promotion` record before making the candidate a stable release.
A rollback uses a new higher patch of a previously qualified image. A
`prod` promotion also checks the minor alias before moving it. The
workflow verifies pending plans and completed promotion records against
attestations from the owner workflow and its recorded run.
The owner workflow locks an ACR tag named
`site-promotion-<pointer>-<version>` before moving each production pointer.
If a run stops after locking the tag, retry that version to complete the
promotion before choosing another version. Services continue to follow
their configured channel.

Use the selected version from the production promotion record. With access to
this repository and the image registries, run:

```sh
tag=vX.Y.Z
version=${tag#v}
repo=FyberLabs/s3r.ch
ghcr=ghcr.io/fyberlabs/s3r.ch
acr=<acr-login-server>/s3r.ch
gh release download "$tag" --repo "$repo" --pattern release-manifest.json
source=$(jq -er '.source_sha // .revision' release-manifest.json)
expected=$(jq -er '.digest' release-manifest.json)
gh attestation verify release-manifest.json --repo "$repo" \
  --signer-workflow "$repo/.github/workflows/release.yml" \
  --source-ref "refs/tags/$tag" --source-digest "$source"

for image in "$ghcr" "$acr"; do
  for ref in "$version" prod latest; do
    digest=$(docker buildx imagetools inspect "$image:$ref" --format '{{json .Manifest}}' | jq -er .digest)
    [ "$digest" = "$expected" ] || exit 1
  done
done
```

For a minor-line promotion, substitute the selected `X.Y` for `prod`. The
recorded digest verifies the image selected by the tag. The existing production path
continues until Infra establishes startup admission for the signed manifest
and sets `SITE_SIGNED_ADMISSION_ACTIVE` through its configuration. The optional
`SITE_PRODUCTION_POINTER` selects the minor line. The default is `prod`.

The existing default-branch TEST deployment still deploys the web and peer
and dispatches the TEST Worker. The tag publication workflow does not
dispatch a production Worker. Infra owns the coordinated production web,
peer, and public-pages Worker rollout.

The earlier tag-driven production entry point is disabled on the default
branch. Tags targeting commits with the older workflow stop at that entry
point. Before using a historical revision for a higher-patch rollback, it
needs a release manifest signed through the current tag publication workflow.

Both workflows use the release environment and the dedicated
S3RCH_RELEASE_CLIENT_ID. Infra needs to bind that client to the release
environment and authorize writes only to the s3r.ch ACR repository. The
existing production app still uses its current Infra-managed image path.
