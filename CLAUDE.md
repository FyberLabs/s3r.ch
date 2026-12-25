@AGENTS.md

Standing operating rules: [FyberLabs/infra `AGENTS.md`](https://github.com/FyberLabs/infra/blob/main/AGENTS.md). Repo-local notes are in `AGENTS.md`.

The site is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

The browser signs in directly through Spanopticon auth-service and Keycloak with PKCE. It calls acl-service, storage, plane, payment-service and events with user tokens. Tenant API keys and signing secrets stay out of the site. GunDB holds encrypted graph data under SociACL.

## Static build

Node 24 runs the Vite toolchain. Install with `npm ci` and build with `npm run build`. Cloudflare Workers Assets serves `dist/` using `edge/wrangler.jsonc`. The existing `NEXT_PUBLIC_` names identify public build inputs listed in `vite.config.ts`. Spanopticon owns the peer and feed snapshot publication. CI checks the client boundary and the built files.
