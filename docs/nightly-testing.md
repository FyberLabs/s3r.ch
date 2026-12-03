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
browser context. This step requires the GitHub scheduled event and the
`s3rch-squad-signup` suite context.

Shared TEST needs ACL's protected enrollment binding, the TEST witness, and
`acl:statements:test-signup` on the existing s3r.ch backend credential.
The site uses the verified wallet cookie to select the account for the ACL
request. Existing terminal-run restrictions still apply. The browser needs
only the wallet and its own SEA keys.

The owner-composed fresh signup scenario calls
`proveSquadEnrollment` in `scripts/nightly-squad-enrollment.ts` after
normal browser signup and account activation. Provide the canonical TEST
tenant, two distinct owner-created forums, the signed-in browser page, and
the product action that admits the generated agent key to the target forum.
Pass the same browser driver's forum navigation and SEA unlock step. The
enrollment check calls it again when it needs to recover an uncertain approval.
The step requires the scheduled `s3rch-squad-signup` suite context.

The step uses Agent access for approval and revocation and exchanges a
native agent challenge for the narrow nest bearer. It requires an explicit
refusal for another forum, an explicit refusal for a new challenge after
revocation, and refusal of the earlier bearer by the companion resolver. It first
checks that the bearer reaches the resolver's time fence, then submits
the exact request after revocation. The stale evaluation avoids creating
a durable machine registration on every scheduled run.
It keeps credentials private and attempts cleanup even after an uncertain
approval. This step does not register the scheduled scenario.
