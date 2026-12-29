# Minimal install (local client)

Develop and test the **static** s3r.ch client on your machine. There is no Node
web server or Docker image in this repository. Gun bootstrap, auth issuance, and
forum storage live in the control plane; see [deployment.md](deployment.md) and
[install-spanopticon.md](install-spanopticon.md) for how those are operated.

Account sign-in behavior is in [oauth-idp.md](oauth-idp.md). Published TEST and
production sites are described in [release.md](release.md).

## Prerequisites

- Node 24 (`engines` in `package.json`)
- npm

## Clone, configure, run

```bash
git clone https://github.com/FyberLabs/s3r.ch.git
cd s3r.ch
npm ci
```

Set the public build inputs your UI needs. `vite.config.ts` lists every
`NEXT_PUBLIC_*` name the build accepts. Details: [configuration.md](configuration.md).

**Account sign-in does not work from the Vite dev server.** `pkceRedirect` in
`lib/identity/pkce-redirect.ts` only allows return URLs on
`https://test.s3r.ch`, `https://s3r.ch`, and `https://www.s3r.ch`, on registered
paths (home, feed, forum, squad, contacts, media, and identity devices). Use TEST
or production to exercise PKCE and enrollment; see
[oauth-idp.md](oauth-idp.md) and
[static client](features/static-client.md#browser-login).

```bash
npm run dev
```

Open the URL Vite prints (default dev server). Use `npm run build` to verify a
production-shaped bundle locally; `npm run preview` serves `dist/` for a quick
smoke check.

CI runs `node scripts/check-static-client.mjs` to ensure the tree stays a static
client with no API routes.

## What minimal local mode means

- **Gun graph in the browser** still uses a bootstrap peer URL (`NEXT_PUBLIC_SEED_PEER_URL` or same-origin `/gun` when you proxy like production).
- **Account sign-in** is unavailable on `localhost`; other UI paths may still run unsigned.
- **No** `S3RCH_SESSION_SIGNING_KEY`, `/api/health`, or `npm start` server — those belonged to retired packaging.

Identity storage, TURN allocation, and Spanopticon-backed features are covered in
[identity-storage.md](identity-storage.md), [durable-graph-and-turn.md](durable-graph-and-turn.md), and [install-spanopticon.md](install-spanopticon.md).
