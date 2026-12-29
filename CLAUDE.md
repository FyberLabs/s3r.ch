@AGENTS.md

Standing operating rules: [FyberLabs/infra `AGENTS.md`](https://github.com/FyberLabs/infra/blob/main/AGENTS.md). Repo-local notes are in `AGENTS.md`.

The site is a static Vite + React 19 client on Cloudflare Workers Assets with zero API routes. Architecture and control-plane boundaries: [docs/features/static-client.md](docs/features/static-client.md).

## Static build

Node 24 runs the Vite toolchain. Install with `npm ci` and build with `npm run build`. Cloudflare Workers Assets serves `dist/` using `edge/wrangler.jsonc`. The existing `NEXT_PUBLIC_` names identify public build inputs listed in `vite.config.ts`. Spanopticon owns the peer and feed snapshot publication. CI checks the client boundary and the built files.
