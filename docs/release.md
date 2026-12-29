# Test and production releases

Before upgrading an outbound publisher, confirm its owner setting uses the
stable SEA principal. See [outbound publisher ownership](configuration.md#outbound-publisher-ownership).

## Version tags and static package

Each merge to `master` gets a stable Git tag on the `MAJOR.MINOR` line in
`VERSION` (`site-version.yml` serializes patch allocation and reuses the tag on
retry). The **Package static site** workflow (`deploy.yml`) builds `dist/` on
pushes and pull requests and uploads the `site-assets` artifact on `master`.
Patch allocation belongs to the merge workflow; PR builds do not advance tags.

**s3r.ch is a forced static site.** This repository produces the Vite client
only. Cloudflare Workers Assets serves `dist/` in production and TEST. Control-
plane services (ACL, auth, storage, plane, and the Gun bootstrap peer for the
s3r.ch tenant) are deployed and integrated through
[Spanopticon](https://github.com/hyperme-sh/spanopticon), not from this repo.
See [static client](features/static-client.md#publishing) and
[install Spanopticon](install-spanopticon.md).

## TEST and production static delivery

`scripts/dispatch-static-publish.mjs` dispatches workflows in FyberLabs/infra on
`main`:

| Dispatch kind | Infra workflow | Role |
| --- | --- | --- |
| `test` | `s3rch-test-static.yml` | Publish a reviewed commit revision to TEST static hosting |
| `refresh` | `s3rch-test-refresh.yml` | Re-verify the revision already selected for TEST |
| `release` | `s3rch-prod-static.yml` | Publish an authorized stable tag to production static hosting |

`scripts/deploy-test.sh` (used from deployment automation) calls the `refresh`
dispatch and then verifies `https://test.s3r.ch` (and optionally the peer route)
against the expected commit via `scripts/verify-deployed-release.mjs`. Details
of Workers routing live in
[Infra spanopticon config](https://github.com/FyberLabs/infra/blob/main/config/spanopticon/README.md).

## Registry promotion (`promote.yml`)

**Promote production** (`.github/workflows/promote.yml`, manual on `master`)
still moves synchronized **GHCR** and **ACR** pointer aliases for
`ghcr.io/fyberlabs/s3r.ch` through `scripts/site-release.mjs`
(`plan-promotion` → `apply-promotion` → `complete-promotion`). Set the workflow
`version` input to the authorized `vX.Y.Z` tag. That step verifies release
manifests and tag ancestry; it is separate from uploading `site-assets` but
part of the authorized production version line. See
[verify-site-release.md](verify-site-release.md) for digest checks.

The GitHub `production` environment uses `S3RCH_RELEASE_CLIENT_ID` for ACR
writes. WalletConnect's build setting comes from `NEXT_PUBLIC_WC_PROJECT_ID` on
the test build and stays identical in production.

The build writes `/version.json` with the public commit revision. The site
footer shows the package version and the first twelve characters of that
revision. TEST verification checks that label on the public homepage when
deployment automation runs.

Install guides: [static client](features/static-client.md),
[Spanopticon connection](install-spanopticon.md), [configuration](configuration.md).

Older guides that describe a Node web process, Azure App Service, Docker session
secrets or `/api/health` on this repository refer to retired packaging.
