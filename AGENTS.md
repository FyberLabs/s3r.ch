# Static client

The site is a static Vite + React 19 client on Cloudflare Workers Assets with zero API routes. Architecture and control-plane boundaries: [docs/features/static-client.md](docs/features/static-client.md).

## Shared policy

Standing operating rules live in [FyberLabs/infra `AGENTS.md`](https://github.com/FyberLabs/infra/blob/main/AGENTS.md), especially **R56** for durable feature specs at `docs/features/<slug>.md` updated with code (ephemeral service-repo issues carry discovery only). Design and architecture context is in [hyperme-sh/docs](https://github.com/hyperme-sh/docs). Shared TEST and production settings live in Infra `config/`; read `docs/CONFIG.md` there before changing deployment wiring.

## Repo-local notes

- **Worktrees:** create or reuse a task worktree from a freshly fetched `master` before editing; keep the primary checkout read-only.
- **Git preflight:** run `git status --short --branch` and `git fetch origin master` before relying on local files.
- **Claims:** follow Infra **R4** before pushing to or reworking a claimed PR or issue.

## Static build

Node 26 runs the Vite toolchain. Install with `npm ci` and build with `npm run build`. Cloudflare Workers Assets serves `dist/` using `edge/wrangler.jsonc`. The existing `NEXT_PUBLIC_` names identify public build inputs listed in `vite.config.ts`. The Gun bootstrap peer and public feed snapshot are operated from hyperme-sh/gun-peer through Spanopticon deployment integration. CI checks the client boundary and the built files.
