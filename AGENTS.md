# Static client

The target for [#920](https://github.com/FyberLabs/s3r.ch/issues/920) is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

The browser signs in directly through Spanopticon auth-service and Keycloak with PKCE. It calls acl-service, storage, plane, payment-service and events with user tokens. Tenant API keys and signing secrets stay out of the site. GunDB holds encrypted graph data under SociACL.

## Shared policy

Standing operating rules live in [FyberLabs/infra `AGENTS.md`](https://github.com/FyberLabs/infra/blob/main/AGENTS.md), especially **R56** for durable feature specs at `docs/features/<slug>.md` updated with code (ephemeral service-repo issues carry discovery only). Design and architecture context is in [hyperme-sh/docs](https://github.com/hyperme-sh/docs). Shared TEST and production settings live in Infra `config/`; read `docs/CONFIG.md` there before changing deployment wiring.

## Repo-local notes

- **Sessions:** s3r.ch keeps its own application sessions (confirmed 2026-12-18). Do not change auth/session logic as part of infra or registry work unless the task explicitly covers it.
- **TEST Compose:** the s3r.ch tenant belongs in the Spanopticon TEST Compose stack (Infra **R32**). Website Container Apps cover public sites only.
- **Container tags:** default-branch merges publish immutable `sha-<40-char-git-sha>` and may advance `:latest` only on the branch tip. `vX.Y.Z` tags publish only on matching git tag pushes. This repo does not publish `:test` or `:prod` image aliases.
- **Worktrees:** create or reuse a task worktree from a freshly fetched `master` before editing; keep the primary checkout read-only.
- **Git preflight:** run `git status --short --branch` and `git fetch origin master` before relying on local files.
- **Claims:** follow Infra **R4** before pushing to or reworking a claimed PR or issue.