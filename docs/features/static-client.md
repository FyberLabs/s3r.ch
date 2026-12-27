# Static client

The site is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

The browser signs in directly through Spanopticon auth-service and Keycloak with PKCE. It calls acl-service, storage, plane, payment-service and events with user tokens. Tenant API keys and signing secrets stay out of the site. GunDB holds encrypted graph data under SociACL.

CI rejects every API route or forbidden dependency. There are no exemptions.

## Static replacements

The web build emits `/version.json` with the public build revision. The independent bootstrap peer answers its own version probe. Read the public feed at `/feed-cache/snapshot.json`. The browser reads Global Privacy Control directly. Set `NEXT_PUBLIC_MEDIA_TENANT_ID` to a public tenant UUID during the build. Invalid or missing values disable tenant-specific media.

The forum page links to the squad workspace. Legacy desktop snapshots, browser crash intake, homepage experiments, fixture signup and held-confirmation forms are retired.

## Account and forum storage

No web process owns a durable account map, provider issuer pin, age record, forum file or snapshot worker. Removing these stores also retires the wallet verification and backup sign-in handlers that require them. Authentication must enforce enrollment at the issuer. The peer alone publishes its public projection atomically.

### Squad names after refresh

Creation signs the chosen name with the unlocked SEA key and stores the
signed record under the forum name key after the server confirms the
forum and owner. The browser treats local storage as untrusted. Both
cached and relayed names go through current writer, owner and posting
checks. A verified live name takes precedence. The cache cannot grant
membership. Other browsers receive the signed name over Gun.

## Browser login

The public `s3rch-web` client uses the [Infra callback declarations](https://github.com/FyberLabs/infra/pull/5286) and [Keycloak registration](https://github.com/hyperme-sh/controlplane-keycloak/pull/103). Each of `https://test.s3r.ch`, `https://s3r.ch` and `https://www.s3r.ch` has 13 exact redirects. Register `/` once and both slash forms of `/contacts`, `/feed`, `/feed/squad`, `/forum`, `/identity/devices` and `/media`. Workers Assets serves the SPA shell for these paths. Preserve the incoming pathname for both authorization and token exchange. Query parameters and fragments belong to local navigation state only.

Set `NEXT_PUBLIC_OIDC_ISSUER` to the HTTPS Keycloak realm URL. The browser creates a single-use S256 PKCE transaction, validates the returned ID token against the issuer keys and keeps the short-lived bearer token in memory. The signed principal and currentKey claims must identify valid SEA keys. No wallet address is promoted to a graph identity. Missing claims fail closed. Reloading requires sign-in again.

The [Spanopticon interface](https://github.com/hyperme-sh/spanopticon/blob/main/docs/s3rch-interfaces.md) still leaves the wallet link and CORS contracts open. Enable `NEXT_PUBLIC_DEVICE_URL` and `NEXT_PUBLIC_LINKED_URL` only after the auth service supplies the corresponding browser operations and issuer mapping. These are public service URLs, never credentials.

## Service access

Public build settings select exact Spanopticon collection URLs. Set `NEXT_PUBLIC_MEDIA_URL` and `NEXT_PUBLIC_VAULT_URL` for storage, `NEXT_PUBLIC_CONTACTS_URL` and `NEXT_PUBLIC_GRANTS_URL` for ACL, and `NEXT_PUBLIC_FORUMS_URL` for Plane. Operations are relative to those collections. Supply no credentials in these URLs. Browser requests omit cookies and reject redirects. A missing collection, absent token or rejected scope makes that operation unavailable.

The gateway owner must confirm browser CORS, scopes and operation schemas for these collections. A token never replaces signature, owner, delegation or decryption checks.

## Network operations

Set `NEXT_PUBLIC_TURN_URL` to the Spanopticon HTTPS allocation endpoint (`/api/v1/turn/allocate`). Signed-in users request short-lived ICE servers using their access token. An unavailable allocation leaves STUN available. No webhook delivery, third-party posting, payment or oracle handler runs beside the site.

## Public lookups

ENS and Polygon UNS names require reverse and matching forward records. Farcaster, Lens and RSS3 are independent public requests. A timeout, denied CORS request or mismatch leaves the claim empty. These lookups do not confer authority. The MCP catalog request contacts only the official registry and validates active status and exact name. It never connects to a listed tool.

## Static build

Node 24 runs the Vite toolchain. Install with `npm ci` and build with `npm run build`. Cloudflare Workers Assets serves `dist/` using `edge/wrangler.jsonc`. The existing `NEXT_PUBLIC_` names identify public build inputs listed in `vite.config.ts`. Spanopticon owns the peer and feed snapshot publication. CI checks the client boundary and the built files.

## Squad identity

The selected SEA key must match the current verified browser login. A replaced login, sign-out or expired grant ends access. The native Squad agent uses its own delegation. Its private identity file must include `authUrl`, the absolute HTTPS Spanopticon agent collection for challenge and exchange. The scheduled fixture reads that value from `SQUAD_AGENT_AUTH_URL`. The site origin remains the signed artifact audience.

## Publishing

Master builds upload the checked `dist/` tree as the `site-assets` artifact. Infra owns Workers Assets delivery and production promotion. See
[the delivery workflow](https://github.com/FyberLabs/infra/blob/main/config/spanopticon/README.md).
The browser preserves the exact registered path, including the trailing slash.
Spanopticon owns peer refresh. No site job sends a seed credential.
Device transfer stays direct and the linked-wallet sign-in controller is retired.

Public feed attachments use `NEXT_PUBLIC_FEED_MEDIA_URL`. Live listings use `NEXT_PUBLIC_LIVE_URL`, conversation reads use `NEXT_PUBLIC_CONVERSATION_URL`, and submissions use `NEXT_PUBLIC_INGEST_URL`. Set these to public HTTPS gateway endpoints at build time. Without a media gateway, live listings link to the original stream.

### First sign-in

PKCE authenticates the account before SEA enrollment. When the ID token has
neither signing claim, the browser requests an account-bound challenge from
Spanopticon Auth at `NEXT_PUBLIC_SEA_AUTH_ORIGIN`. It stores a locally
generated pair in origin IndexedDB and submits only its signing public key,
challenge and signature. A previously enrolled account requires its original
key. Authentication alone does not enable graph operations. Clearing site
data loses this local key. The service cannot recover it.
See [the enrollment contract](https://github.com/hyperme-sh/spanopticon/pull/251).

### TEST sign-in

Infra deploys the reviewed static build to `test.s3r.ch` and runs
`scripts/test-pkce-browser.mjs` in deployment CI. Each of `/forum` and
`/forum/` starts in a fresh headless browser context. The check requires
the exact S256 return URI, TEST issuer login, a successful browser token
exchange and the signed-in session on the original path. Two distinct disposable TEST actors arrive over stdin. The deployment job
provides the pinned Spanopticon first-enrollment assertion beside the driver. No traces or screenshots are saved.

### Fresh SEA sign-in diagnostics

The TEST browser reports the token, SEA challenge and SEA completion POSTs
on failure. A numeric status means a response arrived. `unseen` means the
browser never sent the POST, `pending` means it had no response yet, and
`failed` means the browser reported a request failure. URLs, response bodies,
proofs and actor identifiers stay out of the report.

When NEXT_PUBLIC_SQUAD_STATEMENTS_URL points at the Edge ACL statements collection,
the unlocked fresh owner can create a signed forum on /feed/squad. The per-forum
signing key derives locally from the unlocked SEA key and forum ID. Refresh roster
reads a separate snapshot and verifies the initial owner chain and ownership before
displaying the owner. This first-owner view keeps the display name in page state.
