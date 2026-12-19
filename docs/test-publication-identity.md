# TEST release publication identity (retired)

Default-branch merges no longer mint git tags or GitHub Releases from CI. They
publish immutable `sha-<commit>` container tags and may advance `:latest` when the
commit is still the branch tip. Version image tags publish only on matching `vX.Y.Z`
git tag pushes.

The dedicated `S3RCH_TEST_PUBLICATION_*` GitHub App described in earlier revisions
is no longer used. Remove those TEST environment settings when convenient.

Static dispatch still uses `S3RCH_STATIC_DISPATCH_*` from the deploy workflow.