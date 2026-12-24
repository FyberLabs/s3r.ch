# Nightly integration and E2E tests

Runtime acceptance runs in the single scheduled FyberLabs/infra nightly batch.
The registry is `config/nightly/suites.json` in infra; its runner checks out
current s3r.ch master and records the tested revision. Do not dispatch or rerun
the full suite manually, or run it against shared resources from a workstation.

| Adapter | Coverage |
| --- | --- |
| s3rch-browser | Chromium static feed and standalone startup |
| s3rch-peer | Gun persistence, two-client reconnect and peer restart |
| s3rch-sign-in | Proxied wallet sign-in and Squad challenge |
| s3rch-assignment | Multi-client assignment, revocation and restart recovery |
| s3rch-storage | Blob conditional writes and emulator restart recovery |

Each adapter runs independently so a failed suite does not suppress the others.

PR CI keeps unit/contract tests, upstream SociACL contract verification, builds,
and the existing image smoke. Each issue fix needs regression coverage for its
changed behavior, including denial cases where access or identity is affected.

Infra retains per-command JSON/JUnit results and redacted diagnostics, reports
missing evidence as failure, and tracks recurring failures. Inspect the scheduled
results there; a green build alone does not establish runtime acceptance.

These isolated suites use synthetic identities and disposable local resources.
They do not establish shared TEST or production acceptance, or cover the planned
meeting and media products. Shared TEST suites require infra-owned fixtures and
readiness verification before registration.

### Peer canary rehearsal

The Infra-owned canary fixture supplies distinct baseline and candidate builds.
The scheduled peer canary checks the exact served revision, then exercises the
packaged Gun process with separate Chromium contexts. It starts the baseline,
stops it before the candidate takes the disposable volume, and restores the
baseline after the candidate writes. Existing clients must reconnect and fresh
clients must read the last value. The isolated rehearsal uses the peer's origin
routes. The production adapter attributes the peer through `/_peer/api/version`
and `/_peer/api/health` at public ingress without performing writes there.

### Web and public Worker canary rehearsal

The browser probe verifies the Worker revision on the public document and on
origin fallthrough. It checks the public asset bytes and the origin's own build
revision in one browser context. The scheduled rehearsal also uses the owner
linked-session browser contract and opens the same disposable forum document
with distinct baseline and candidate source. The forum check runs both real
serializers and writers against an in-process conditional Blob substitute. It
checks a prior write on the candidate and a candidate write after restoring
the prior reader. It does not create a session, record or Blob in production.

### Scheduled user-owned Squad enrollment

The scheduled browser setup calls `setupFreshSquadOwner` from
`scripts/nightly-squad-owner-setup.ts` with a Chromium browser. It opens a
fresh context, creates an unfunded wallet, signs in through the ordinary
wallet controls, registers the browser-generated SEA key, and activates the
SEA session. It then creates two Squads through the owner UI. The result
includes the two forum IDs, the owner principal, and a function to close the
browser context. The scheduled GitHub event and the `s3rch-squad-signup` suite
context apply to the original run and its retries.

Shared TEST needs ACL's protected enrollment binding, the TEST witness, and
`acl:statements:test-signup` on the existing s3r.ch backend credential.
The site uses the verified wallet cookie to select the account for the ACL
request. Existing terminal-run restrictions still apply. The browser needs
only the wallet and its own SEA keys.

The signup POST forwards only a scrubbed upstream status when a scoped Squad
fixture is present: response header `X-S3RCH-Signup-Upstream` is either an
HTTP status code or `no-response`. The scheduler receipt may append
`sea-register-submit-http-503-acl-<code>` for a refused enrollment POST.
The route retries once after the shared authority-second wait when the ACL
call fails without a conflict, and allows a longer bounded wait for the
`test-signup` ACL operation so a cold credential read can finish.

Infra runs the product-owned entry point in
`scripts/nightly-squad-signup.ts` with the declared TEST tenant. It registers a
fresh native agent key through the TEST signup route with a separate browser
wallet session. The owner then opens its Squad, admits that contributor through
Agent access, and approves it for the narrow Visor Nest scope.

The same signed-in Squad must render the agent as a Companion and keep its
external participant visible when the companion is removed. The run clears
the roster, revokes the delegation, and checks explicit refusal of a challenge
for another forum and after revocation, as well as refusal of the earlier
bearer. The two roster observations and cleanup have separate CI case results.

In the same owner-created forum, the signed-in owner creates a map node and
task, then hands it off to the local agent. The agent reads the task, branch,
source link and handoff through the forum-scoped project endpoint. It reopens
its saved identity and resumes at the saved cursor with a fresh bearer. After
revocation the same request must fail while that bearer is still within its
lifetime. The report records `squad-task-resumed` and
`revoked-squad-task-resume-refused` separately. This case uses the lease-free
task-ID path. Plane-delivery resume belongs to the Hypermesh-backed journey.

The owner also opts into artifact drafts for that agent. The local reporter
publishes a signed brief on the assigned revision, and the owner reads back
the exact revision, contributor and source. Replaying the signed write
with the earlier unexpired bearer after revocation must fail. The report
records `squad-artifact-published` and `revoked-squad-artifact-write-refused`
separately.

The browser wallet passes SIWE and age checks and receives a short-lived,
signup-only cookie for this run. Its scoped SEA proof enrolls a disposable
principal. Infra reserves the run capability before opening the browser. The
TEST controller asks ACL to retire the fixture's principals, forums and grants,
then removes the companion record, its reservation, and the fixture's local
project record. The next natural run can retry cleanup after interruption.
