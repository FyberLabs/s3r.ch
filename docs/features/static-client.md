# Static client

The target for [#920](https://github.com/FyberLabs/s3r.ch/issues/920) is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

The browser signs in directly through Spanopticon auth-service and Keycloak with PKCE. It calls acl-service, storage, plane, payment-service and events with user tokens. Tenant API keys and signing secrets stay out of the site. GunDB holds encrypted graph data under SociACL.

During the cut, `scripts/static-client-remaining.json` names every existing exception by path and finding. Remove entries alongside their callers. CI rejects new locations, extra occurrences and stale entries. Once the last entry goes, remove the list. Check the boundary with `node scripts/check-static-client.mjs`. A new `app/api/example/route.ts` must fail even if another route was removed.

## Static replacements

The web build emits `/version.json` with the public build revision. The independent bootstrap peer answers its own version probe. Read the public feed at `/feed-cache/snapshot.json`. The browser reads Global Privacy Control directly. Set `NEXT_PUBLIC_MEDIA_TENANT_ID` to a public tenant UUID during the build. Invalid or missing values disable tenant-specific media.

The forum page links to the squad workspace. Legacy desktop snapshots, browser crash intake, homepage experiments and held-confirmation forms are retired. The server TEST signup fixture retires with the cookie session. Scheduled signup needs a replacement backed by the identity owner before it can qualify a fresh account.

## Account and forum storage

No web process owns a durable account map, provider issuer pin, age record, forum file or snapshot worker. Removing these stores also retires the wallet verification and backup sign-in handlers that require them. Authentication must enforce enrollment at the issuer. The peer alone publishes its public projection atomically.

## Browser login

Register each sign-in page as an exact return URI for the public `s3rch-web` client. Set `NEXT_PUBLIC_OIDC_ISSUER` to the HTTPS Keycloak realm URL. The browser creates a single-use S256 PKCE transaction, validates the returned ID token against the issuer keys and keeps the short-lived bearer token in memory. The signed principal and currentKey claims must identify valid SEA keys. No wallet address is promoted to a graph identity. Missing claims fail closed. Reloading requires sign-in again.

The [Spanopticon interface](https://github.com/hyperme-sh/spanopticon/blob/main/docs/s3rch-interfaces.md) still leaves the wallet link and CORS contracts open. Enable `NEXT_PUBLIC_DEVICE_URL` and `NEXT_PUBLIC_LINKED_URL` only after the auth service supplies the corresponding browser operations and issuer mapping. These are public service URLs, never credentials.

## Service access

Public build settings select exact Spanopticon collection URLs. Set `NEXT_PUBLIC_MEDIA_URL` and `NEXT_PUBLIC_VAULT_URL` for storage, `NEXT_PUBLIC_CONTACTS_URL` and `NEXT_PUBLIC_GRANTS_URL` for ACL, and `NEXT_PUBLIC_FORUMS_URL` for Plane. Operations are relative to those collections. Supply no credentials in these URLs. Browser requests omit cookies and reject redirects. A missing collection, absent token or rejected scope makes that operation unavailable.

The gateway owner must confirm browser CORS, scopes and operation schemas for these collections. A token never replaces signature, owner, delegation or decryption checks.

## Network operations

Set `NEXT_PUBLIC_TURN_URL` to the Spanopticon HTTPS allocation endpoint (`/api/v1/turn/allocate`). Signed-in users request short-lived ICE servers using their access token. An unavailable allocation leaves STUN available. No webhook delivery, third-party posting, payment or oracle handler runs beside the site.

## Public lookups

ENS and Polygon UNS names require reverse and matching forward records. Farcaster, Lens and RSS3 are independent public requests. A timeout, denied CORS request or mismatch leaves the claim empty. These lookups do not confer authority. The MCP catalog request contacts only the official registry and validates active status and exact name. It never connects to a listed tool.
Supply `NEXT_PUBLIC_MEDIA_URL` for signed-in media. Native Squad agent identity files require `authUrl`, the external Spanopticon HTTPS agent collection. The scheduled fixture reads `SQUAD_AGENT_AUTH_URL`.

Public feed attachments use `NEXT_PUBLIC_FEED_MEDIA_URL`. Live listings use `NEXT_PUBLIC_LIVE_URL`, conversation reads use `NEXT_PUBLIC_CONVERSATION_URL`, and submissions use `NEXT_PUBLIC_INGEST_URL`. Set these to public HTTPS gateway endpoints at build time. Without a media gateway, live listings link to the original stream.
