<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Shared policy

Standing operating rules live in [FyberLabs/infra `AGENTS.md`](https://github.com/FyberLabs/infra/blob/main/AGENTS.md), especially **R56** for durable feature specs at `docs/features/<slug>.md` updated with code (ephemeral service-repo issues carry discovery only). Design and architecture context is in [hyperme-sh/docs](https://github.com/hyperme-sh/docs). Shared TEST and production settings live in Infra `config/`; read `docs/CONFIG.md` there before changing deployment wiring.

## Repo-local notes

- **Sessions:** s3r.ch keeps its own application sessions (confirmed 2026-12-18). Do not change auth/session logic as part of infra or registry work unless the task explicitly covers it.
- **TEST Compose:** the s3r.ch tenant belongs in the Spanopticon TEST Compose stack (Infra **R32**). Website Container Apps cover public sites only.
- **Container tags:** default-branch merges publish immutable `sha-<40-char-git-sha>` and may advance `:latest` only on the branch tip. `vX.Y.Z` tags publish only on matching git tag pushes. This repo does not publish `:test` or `:prod` image aliases.
- **Worktrees:** create or reuse a task worktree from a freshly fetched `master` before editing; keep the primary checkout read-only.
- **Git preflight:** run `git status --short --branch` and `git fetch origin master` before relying on local files.
- **Claims:** follow Infra **R4** before pushing to or reworking a claimed PR or issue.