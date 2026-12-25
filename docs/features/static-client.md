# Static client

The target for [#920](https://github.com/FyberLabs/s3r.ch/issues/920) is a static Vite + React 19 client served by Cloudflare Workers Assets with zero API routes. Spanopticon owns the backend and hosts the GunDB bootstrap peer for the s3r.ch tenant. No Worker handles API requests.

The browser signs in directly through Spanopticon auth-service and Keycloak with PKCE. It calls acl-service, storage, plane, payment-service and events with user tokens. Tenant API keys and signing secrets stay out of the site. GunDB holds encrypted graph data under SociACL.

During the cut, `scripts/static-client-remaining.json` names every existing exception by path and finding. Remove entries alongside their callers. CI rejects new locations, extra occurrences and stale entries. Once the last entry goes, remove the list. Check the boundary with `node scripts/check-static-client.mjs`. A new `app/api/example/route.ts` must fail even if another route was removed.

## Static replacements

The web build emits `/version.json` with the public build revision. The independent bootstrap peer answers its own version probe. Read the public feed at `/feed-cache/snapshot.json`. The browser reads Global Privacy Control directly. Set `NEXT_PUBLIC_MEDIA_TENANT_ID` to a public tenant UUID during the build. Invalid or missing values disable tenant-specific media.

<<<<<<< HEAD
The forum page links to the squad workspace. Legacy desktop snapshots, browser crash intake, homepage experiments and held-confirmation forms are retired. The TEST signup route stays with its caller until the browser login cutover.

## Account and forum storage

No web process owns a durable account map, provider issuer pin, age record, forum file or snapshot worker. Removing these stores also retires the wallet verification and backup sign-in handlers that require them. Authentication must enforce enrollment at the issuer. The peer alone publishes its public projection atomically.
=======
The forum page links to the squad workspace. Legacy desktop snapshots, browser crash intake, homepage experiments and held-confirmation forms are retired. Keep the age confirmation and TEST enrollment routes until their sign-in flows retire together.
>>>>>>> codex/912-static
