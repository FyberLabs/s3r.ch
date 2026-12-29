# Test and production releases

Before upgrading an outbound publisher, confirm its owner setting uses the
stable SEA principal. See [outbound publisher ownership](configuration.md#outbound-publisher-ownership).

Each merge to `master` gets a stable Git tag on the `MAJOR.MINOR` line in
`VERSION`. The static site workflow serializes patch allocation and reuses the
existing tag on retry. The package build and TEST readiness checks cannot
block tagging or roll back a tag. PRs can raise the major or minor line,
but patch allocation belongs to the merge workflow.

For an authorized production version, run **Promote production** from the
default branch (`master`) and set the workflow `version` input to the selected
`vX.Y.Z` tag. Production rollout uses that explicit version tag.

**s3r.ch is a forced static site.** This repository builds the Vite client and
uploads the `dist/` tree as the `site-assets` artifact. Cloudflare Workers
Assets serves those files. Backend logic, the Gun bootstrap peer, auth issuance,
forum storage and tenant APIs belong in
[Spanopticon](https://github.com/hyperme-sh/spanopticon), not in this repo. See
[static client](features/static-client.md#publishing) and
[install Spanopticon](install-spanopticon.md).

Infra reconciles **https://s3r.ch** and **https://test.s3r.ch** to the reviewed
static build on the selected semver line after a successful apply and on a
fifteen-minute cadence. It verifies the manifest, tag commit, successful site
package build and deployed Worker revision. There is no per-release session
secret setup, container rebuild or manual digest pin for the public site.
Failed deployment remains a failure until a subsequent reconciliation succeeds;
it is never recorded as accepted production.

The GitHub `release` environment has no required reviewer. Publication does not
require branch protection. Default-branch ancestry and trusted release scripts
remain enforced. WalletConnect's build setting is taken from
`NEXT_PUBLIC_WC_PROJECT_ID` on the test build and remains identical in
production.

The build writes `/version.json` with the public commit revision. The site
footer shows the package version and the first twelve characters of that
revision. TEST CI checks that label on the public homepage.

Install guides: [static client](features/static-client.md),
[Spanopticon connection](install-spanopticon.md), [configuration](configuration.md).

Older guides that describe a Node web process, Azure App Service, Docker session
secrets or `/api/health` on this repository refer to retired packaging. Use
Spanopticon for peer and service deployment; use this repo only for the static
asset build and its CI.