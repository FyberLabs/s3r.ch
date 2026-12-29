# Deploying s3r.ch

This repository ships a **static** Vite + React 19 client. There is no `Dockerfile`,
Node server, or session-signing secret in this tree. Production and TEST sites are
built from tagged releases and published through FyberLabs/infra Workers Assets
workflows ([release.md](release.md),
[s3r.ch assets](https://github.com/FyberLabs/infra/blob/main/docs/features/s3rch-assets.md)).

## What this repo produces

| Piece | Where |
| --- | --- |
| Browser app | `npm run build` → `dist/`, served as Workers Assets (`edge/wrangler.jsonc` describes the asset binding used for local/preview tooling) |
| Public revision | `dist/version.json` and the site footer |
| In-browser auth and API calls | Documented in [oauth-idp.md](oauth-idp.md); tokens stay in memory |

## What the static client calls

The build embeds public `NEXT_PUBLIC_*` endpoints for control-plane collections
(issuer, auth enrollment, ACL, storage, plane, TURN, media, and related gateways).
Those services are deployed and integrated by the network operator; this repo only
consumes their HTTPS APIs from the browser. Forum data, snapshots, and Gun mesh
state are not owned by a process in this repository.

## Gun bootstrap peer

Gun relay and the public feed snapshot for s3r.ch come from
[hyperme-sh/gun-peer](https://github.com/hyperme-sh/gun-peer), deployed with the
`s3rch-peer` enterprise Compose profile (`compose.s3rch-peer.yaml`) in the
deployment integration repository. Browsers reach the peer on the public site
origin (for example `/gun` and `/feed-cache/snapshot.json` on TEST and
production). Configure `NEXT_PUBLIC_SEED_PEER_URL` at build time when the client
should use a hosted peer URL directly.

## Local development

To work on the client against live or local control-plane endpoints, use
[install-minimal.md](install-minimal.md). For tenant wiring and public build
inputs, see [static client](features/static-client.md) and
[configuration.md](configuration.md).

## Related repositories

- This client: [FyberLabs/s3r.ch](https://github.com/FyberLabs/s3r.ch)
- Gun peer: [hyperme-sh/gun-peer](https://github.com/hyperme-sh/gun-peer)
- SociACL (`sociacl-ids`, Check in `lib/identity/check.ts`): [FyberLabs/SociACL](https://github.com/FyberLabs/SociACL)
- Platform design: [hyperme-sh/docs design paper](https://github.com/hyperme-sh/docs/blob/main/design/v0-plus-design-paper.md)
- Gun library: [amark/gun](https://github.com/amark/gun)
