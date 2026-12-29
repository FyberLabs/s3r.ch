# Nightly integration and E2E tests

## Where nightlies live (direction)

- **SociACL library nightlies** belong in [FyberLabs/SociACL](https://github.com/FyberLabs/SociACL) (contract, vectors, crate-level checks on that repo’s schedule).
- **Nightly ownership:** This repository may run its own nightlies that set up fixtures and run checks. Integration and e2e nightlies, including SociACL with the live TEST s3r.ch client, live in [hyperme-sh/spanopticon](https://github.com/hyperme-sh/spanopticon) and are scheduled there.

Per-service adapters, browser drivers and disposable fixtures generally belong in the repository that owns the behavior under test. Internal cryptographic fixtures and internal-only operational data fixtures stay in FyberLabs/infra. Public repos may still ship synthetic test vectors for unit and isolated browser suites.

| Area | Where it runs today |
| --- | --- |
| s3r.ch unit and contract tests | This repo on every PR |
| Upstream SociACL contract pin check | This repo (`check-sociacl-contract.mjs --upstream`) |
| Static client boundary and asset build | This repo CI |

PR CI keeps regression coverage for changed behavior, including denial cases where access or identity is affected. A green unit build alone does not establish shared TEST or production runtime acceptance.

## TEST static delivery and browser checks (Infra)

[FyberLabs/infra `.github/workflows/s3rch-test-pkce.yml`](https://github.com/FyberLabs/infra/blob/main/.github/workflows/s3rch-test-pkce.yml) owns TEST static build and deploy for s3r.ch.

**Scheduled** (`4,19,34,49 * * * *`, about every fifteen minutes): builds the latest stable static release from `FyberLabs/s3r.ch` `master` when `test.s3r.ch` does not already serve that revision, deploys Workers Assets, and reconciles TEST routes. Optional browser steps run only when a manual workflow dispatch supplies fixture inputs (see below); the schedule does not set those inputs.

**Manual `workflow_dispatch`** can add browser verification on the already served TEST site:

| Input | Spanopticon script (checked out by Infra) | What it exercises |
| --- | --- | --- |
| (none of the optional flags) | `sea-first-login.mjs` via `scripts/test-pkce-browser.mjs` in s3r.ch | Two disposable TEST actors complete PKCE sign-in and first SEA enrollment on `https://test.s3r.ch` |
| `static_parity` | [`static-parity.mjs`](https://github.com/hyperme-sh/spanopticon/blob/main/scripts/test_vm_nightly/static-parity.mjs) (+ `sea-first-login.mjs`, `siwe-test-wallet.mjs`) | Room delivery, social capture, sample attestation, issuer SIWE parity, and related control-plane POST checks |
| `squad_owner_only` | [`squad-owner.mjs`](https://github.com/hyperme-sh/spanopticon/blob/main/scripts/test_vm_nightly/squad-owner.mjs) | Fresh Squad owner SEA registration on served TEST |
| `squad_create_and_read` | `squad-owner.mjs` | Fresh owner creates a Squad and verifies roster without redeploying |
| `squad_owner_65` | `squad-owner.mjs` | Sixty-five fresh owners; owner 65 creates and reads a Squad |
| `squad_delegation` | `squad-owner.mjs` | Squad ACL approval, grant readback and revocation |

`static_parity` and the Squad-owner scripts are **not** on a schedule; they run only through that manual dispatch.

## Legacy `NIGHTLY_SUITE` adapters in this repo

Several scripts still require Infra’s removed
`nightly-integration.yml` schedule context, for example
`scripts/startup-browser-fixture.mjs` (`startup-linked-browser`) and
`scripts/test-seed-handoff.mjs` (`s3rch-peer-canary`). Because that workflow
no longer exists, those adapters do not run today. Local and PR tests still
cover the behaviors they target where equivalent unit or browser fixtures exist
(for example [SEA grants nightly](sea-grants-nightly.md) as an isolated script).

## Peer and static-site canary rehearsals

Canary scripts in this repository compare baseline and candidate static builds
and exercise packaged peer behavior with disposable volumes. They attribute the
peer through public ingress version probes and keep writes off production paths.
