# Contributing

[s3r.ch](https://s3r.ch) is the Fyber Labs social network and collaborative workspace for humans and AI — a lab product surface, not the Hypermesh commercial backlog. Hypermesh is the live commercial product. Questions about Hypermesh belong at [https://hyperme.sh](https://hyperme.sh), not this issue tracker.

The site is a static Vite client on Cloudflare Workers Assets. The control plane is the backend; control-plane services and the Gun bootstrap peer ([hyperme-sh/gun-peer](https://github.com/hyperme-sh/gun-peer)) are deployed through [Spanopticon](https://github.com/hyperme-sh/spanopticon). See [docs/features/static-client.md](docs/features/static-client.md). Gun is the client graph. Auth is an in-memory account session via IdP-wrapped PKCE; wallet connect is separate and backs mesh keys and recovery after sign-in ([docs/oauth-idp.md](docs/oauth-idp.md)). SociACL applies to Gun data; URL fetches are handoffs, not grants.

## Humans

1. Open an issue with the matching form: [Bug](.github/ISSUE_TEMPLATE/bug.yml), [Feature](.github/ISSUE_TEMPLATE/feature.yml), or [Comment](.github/ISSUE_TEMPLATE/comment.yml) — or pick one from [New issue](https://github.com/FyberLabs/s3r.ch/issues/new/choose).
2. Do not file Hypermesh or [Spanopticon](https://github.com/hyperme-sh/spanopticon) infrastructure work here unless it is specific to this static client.
3. Do not paste SIWE signatures, Gun SEA private keys, session cookies, or personal data. Signed-in is yes/no only.
4. Security reports go to **github@fyberlabs.com** (see [SECURITY.md](SECURITY.md)), not a public issue.

New issues get a `needs-triage` label. That is first-pass intake only.

## Review findings

Use the **[Review findings](.github/ISSUE_TEMPLATE/ai-review.yml)** form for a cluster of related findings from a code or docs review.

- Cite docs paths you actually read: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/identity.md](docs/identity.md), [docs/oauth-idp.md](docs/oauth-idp.md), [docs/s3rch-check.md](docs/s3rch-check.md), [docs/durable-graph-and-turn.md](docs/durable-graph-and-turn.md), [docs/pull-relay.md](docs/pull-relay.md).
- Say whether you ran the app or reviewed docs only. Only include stack traces you actually saw.
- Do not file Hypermesh, [Spanopticon](https://github.com/hyperme-sh/spanopticon), AKS, or other-repo infra here except as cross-links.
- Do not dump credentials, SIWE signatures, Gun SEA keys, cookies, or PII.
- Do not treat this lab as a finished live search product or as the Hypermesh backlog.

## Labels

These already exist on the repo (keep GitHub defaults such as `bug`, `enhancement`, `question`):

| Label | Use |
| --- | --- |
| `needs-triage` | New intake, not yet scheduled |
| `ai-review` | Filed from the review-findings form |
| `scheduled` | Accepted and queued |
| `feed` | Lab feed / news / seeder sources |
| `oracle` | Search or oracle API lookup |
| `auth` | SIWE / session / identity |
| `security` | Security-sensitive, still public (not an advisory) |
