# Test and production releases

Before upgrading an outbound publisher, confirm its owner setting uses the
stable SEA principal. See [outbound publisher ownership](configuration.md#outbound-publisher-ownership).

## Version tags and static package

Each merge to `master` gets a stable Git tag on the `MAJOR.MINOR` line in
`VERSION` (`site-version.yml` serializes patch allocation and reuses the tag on
retry). The **Package static site** workflow (`deploy.yml`) builds `dist/` on
every push and pull request and uploads the `site-assets` artifact. Patch tags
advance only on `master` merges, not from PR builds alone.

**s3r.ch is a static site.** This repository produces the Vite client only.
Cloudflare Workers Assets serves `dist/` on TEST and production. Control-plane
services (auth, ACL, storage, plane, and the Gun bootstrap peer for the s3r.ch
tenant) are operated outside this repo. See
[static client](features/static-client.md) and
[install Spanopticon](install-spanopticon.md).

## TEST and production static delivery

FyberLabs/infra owns Workers Assets publication. See
[s3r.ch assets](https://github.com/FyberLabs/infra/blob/main/docs/features/s3rch-assets.md)
for the full routing, build settings, and promotion checks.

| Workflow | Trigger | Role |
| --- | --- | --- |
| [`s3rch-test-pkce.yml`](https://github.com/FyberLabs/infra/blob/main/.github/workflows/s3rch-test-pkce.yml) | Schedule (~every 15 minutes) | Build the latest stable tag from `master` when needed and deploy to `https://test.s3r.ch` |
| [`s3rch-production-assets.yml`](https://github.com/FyberLabs/infra/blob/main/.github/workflows/s3rch-production-assets.yml) | Manual `workflow_dispatch` | Publish an authorized stable tag to production Workers Assets |
| `s3rch-production-indexnow.yml` (this repo) | Manual after production promotion | POST sitemap URLs to IndexNow (`continue-on-error`); see [seo-exposure](features/seo-exposure.md) |

Optional browser verification on TEST (PKCE sign-in, `static-parity`, Squad
owner scripts) runs only through manual inputs on `s3rch-test-pkce.yml`, not on
the scheduled deploy. Details are in that workflow and in
[nightly-testing.md](nightly-testing.md).

## Registry promotion (`promote.yml`)

**Promote production** (`.github/workflows/promote.yml`, manual on `master`) is
a **legacy** GHCR and **ACR** pointer move for `ghcr.io/s3r-ch/s3r.ch` via
`scripts/site-release.mjs`. It does not publish the static Workers Assets site.
Set the workflow `version` input to the authorized `vX.Y.Z` tag. See
[verify-site-release.md](verify-site-release.md).

The GitHub `prod` environment uses `S3RCH_RELEASE_CLIENT_ID` for ACR
writes.

The build writes `/version.json` with the public commit revision. The site footer
shows the package version and the first twelve characters of that revision.

Older guides that describe a Node web process, Azure App Service, Docker session
secrets or `/api/health` on this repository refer to retired packaging.
