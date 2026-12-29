# Nightly integration and E2E tests

Shared runtime acceptance is orchestrated from service repositories and from
FyberLabs/infra scheduled jobs. The VPN scheduler is the main trigger for
integration runs against the TEST control plane. Do not dispatch full shared
suites manually or run them against shared resources from a workstation.

Per-service adapters, browser drivers and disposable fixtures belong in the
repository that owns the behavior under test. Internal cryptographic fixtures
and internal-only operational data fixtures stay in FyberLabs/infra. Public repos
may still ship synthetic test vectors for unit and isolated browser suites.

| Area | Where it runs |
| --- | --- |
| s3r.ch unit and contract tests | This repo on every PR |
| `sociacl-ids` / upstream contract verification | This repo (`check-sociacl-contract.mjs --upstream`) |
| Static client boundary and asset build | This repo CI |
| TEST VM suites wired in `scripts/test_vm_nightly/` | Spanopticon nightly (plane, payment, Keycloak health; see that repo’s `run.py` and `suites.py`) |

PR CI keeps regression coverage for changed behavior, including denial cases where
access or identity is affected. A green unit build alone does not establish shared
TEST or production runtime acceptance.

### Spanopticon scripts that touch s3r.ch

Only cite journeys present in Spanopticon’s tree:

- [`static-parity.mjs`](https://github.com/hyperme-sh/spanopticon/blob/main/scripts/test_vm_nightly/static-parity.mjs) — PKCE sign-in, SEA first enrollment, and issuer-page SIWE parity on `https://test.s3r.ch`, plus scoped control-plane API checks.
- [`squad-owner.mjs`](https://github.com/hyperme-sh/spanopticon/blob/main/scripts/test_vm_nightly/squad-owner.mjs) — scheduled Squad owner enrollment on the TEST VM ([Spanopticon #317](https://github.com/hyperme-sh/spanopticon/issues/317)).

Isolated scripts in **this** repository (for example
[SEA grants nightly](sea-grants-nightly.md), peer/web canaries, infra-scheduled
adapters guarded by `NIGHTLY_SUITE`) register with whichever scheduler owns their
lane.

### Peer and static-site canary rehearsals

Canary scripts here compare baseline and candidate static builds and exercise
packaged peer behavior with disposable volumes. They attribute the peer through
public ingress version probes and keep writes off production paths.
