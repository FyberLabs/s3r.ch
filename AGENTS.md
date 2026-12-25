# Static client

The site is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

The browser signs in directly through Spanopticon auth-service and Keycloak with PKCE. It calls acl-service, storage, plane, payment-service and events with user tokens. Tenant API keys and signing secrets stay out of the site. GunDB holds encrypted graph data under SociACL.

## Shared policy

Standing operating rules live in [FyberLabs/infra `AGENTS.md`](https://github.com/FyberLabs/infra/blob/main/AGENTS.md), especially **R56** for durable feature specs at `docs/features/<slug>.md` updated with code (ephemeral service-repo issues carry discovery only). Design and architecture context is in [hyperme-sh/docs](https://github.com/hyperme-sh/docs). Shared TEST and production settings live in Infra `config/`; read `docs/CONFIG.md` there before changing deployment wiring.

## Repo-local notes

- **Worktrees:** create or reuse a task worktree from a freshly fetched `master` before editing; keep the primary checkout read-only.
- **Git preflight:** run `git status --short --branch` and `git fetch origin master` before relying on local files.
- **Claims:** follow Infra **R4** before pushing to or reworking a claimed PR or issue.

## Static build

Node 24 runs the Vite toolchain. Install with `npm ci` and build with `npm run build`. Cloudflare Workers Assets serves `dist/` using `edge/wrangler.jsonc`. The existing `NEXT_PUBLIC_` names identify public build inputs listed in `vite.config.ts`. Spanopticon owns the peer and feed snapshot publication. CI checks the client boundary and the built files.
