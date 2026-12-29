# Nightly integration and E2E tests

Shared runtime acceptance runs in the **hyperme-sh/spanopticon** nightly
integration suite. The VPN scheduler is the main trigger for those runs. Do not
dispatch the full shared suite manually or run it against shared resources from
a workstation.

Per-service adapters, browser drivers and disposable fixtures belong in the
repository that owns the behavior under test. Cryptographic vectors and other
internal-only fixture data stay in FyberLabs/infra and never in public repos.
Remove or avoid stale wording that treats infra as the owner of service nightly
fixtures or the central integration registry.

| Area | Where it runs |
| --- | --- |
| s3r.ch unit and contract tests | This repo on every PR |
| SociACL consume contract verification | This repo (`check-sociacl-contract.mjs --upstream`) |
| Static client boundary and asset build | This repo CI |
| Shared TEST browser, peer, sign-in and storage journeys | Spanopticon nightly (see that repo's `scripts/test_vm_nightly/` and integration docs) |

PR CI keeps regression coverage for changed behavior, including denial cases where
access or identity is affected. A green unit build alone does not establish shared
TEST or production runtime acceptance.

Isolated scripts in this repository (for example
[SEA grants nightly](sea-grants-nightly.md)) register with whichever scheduler
owns their lane. They use synthetic identities and local substitutes unless the
owning integration suite supplies scoped TEST credentials.

### Peer and static-site canary rehearsals

Canary scripts in this repo compare baseline and candidate static builds and
exercise packaged peer behavior with disposable volumes. They attribute the peer
through public ingress version probes and keep writes off production paths.
Fixture staging for shared environments is owned by the service or Spanopticon
integration job, not by a generic infra-owned nightly matrix.

### Scheduled user-owned Squad enrollment

[Spanopticon #317](https://github.com/hyperme-sh/spanopticon/issues/317)
tracks the TEST VM journey. Its browser entry point is
[squad-owner.mjs](https://github.com/hyperme-sh/spanopticon/blob/main/scripts/test_vm_nightly/squad-owner.mjs).
The site no longer supplies a scheduler, signup script or server-side
scheduled-run verifier. The TEST VM still consumes a signup credential
for the deployed service. Retiring the old scripts does not rotate it.