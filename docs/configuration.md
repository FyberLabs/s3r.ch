# Configuration reference

## Public site

Vite embeds only the public endpoint names and identifiers listed in `vite.config.ts`. Use Node 24 and `npm run build`. Configure `NEXT_PUBLIC_OIDC_ISSUER` and the public Spanopticon service collections at build time. Configure `NEXT_PUBLIC_MEDIA_TENANT_ID` for the private media UI and `NEXT_PUBLIC_SEED_PEER_URL` for the hosted peer. Each site build contains public values only. Never give the build tenant credentials.

## Supporting tools and historical deployment settings

The configuration checker tracks references in tooling and deployment scripts separately from the browser bundle. These settings do not configure Workers Assets.

| Setting | Required | Default | Secret | What it does |
| --- | --- | --- | --- | --- |
| `S3RCH_NIGHTLY_RUN_CONFIG` | no | unset | yes | Private TEST owner JSON with separate controller/owner keys and both declared suite scopes. Enables guarded Next entry routing when explicitly configured; absent preserves native handlers, malformed or changed configuration refuses. No credentials or reader cases are installed by source wiring. |
| `S3RCH_MEDIA_SIGNING_KEY_FILE` | identity | unset | no | Path to the read-only media signing key. |
| `S3RCH_SERVICE_CREDENTIAL_FILE` | for ACL and replay | unset | no | Path to the mounted service credential. |
| `S3RCH_SESSION_SIGNING_KEY_FILE` | identity | unset | no | Path to the read-only session signing key. |
| `S3RCH_DEVICE_TRANSFER_CONFIG` | for device transfer | unset | no | Exact scope, Auth/ACL routes and existing OIDC provider; see below. |
| `S3RCH_FORUM_ACCEPTANCE_POLICY` | optional | unset | no | JSON object with an `audience` and one to eight independent P-384 `observerKeys`. Install only after the owning ACL source supplies durable acceptance receipts for both grants and cancellations. This is public receipt trust, separate from owner-chain rotation. |
| `GUN_FILE` | no | `data/radata` under the process cwd; the image sets `/app/data/radata` | no | Directory for this process's Gun radisk. Create it on a persistent volume. |
| `GUN_SNAPSHOT` | no | `data/snapshot.json` under the cwd; the image sets `/app/data/snapshot.json` | no | JSON cache of seeder public items. |
| `SPANOPTICON_API_KEY` | no | unset | yes | `X-Api-Key` for the TURN, oracles, and payments hops. All three of this key, `SPANOPTICON_TENANT_ID`, and that hop's base must be set or the hop stays unconfigured. |
| `SPANOPTICON_TENANT_ID` | no | unset | no | Marketplace tenant UUID sent as `X-Tenant-ID`. An identifier. The process treats a missing value as unconfigured. |
| `S3RCH_FORUM_STORAGE` | no | file | no | Local forum file tooling accepts file mode only. |
| `S3RCH_FORUM` | no | `data/forum-v2.json` under the cwd (`/app/data/forum-v2.json` in the image) | no | A configured file base path gets the suffix `.v2`. The principal store starts empty. |
| `S3RCH_TEST_SQUAD_SCHEDULER_JWK` | no | unset | no | Server-only P-384 public JWK from the Infra TEST Key Vault. The API requires its versioned key ID and ES384 signatures for Squad scheduler assertions. |
| `S3RCH_LOGIN_PROVIDERS` | no | SIWE, plus one provider id `spanopticon` built from `S3RCH_OAUTH_*` when the issuer is set | no | JSON array that replaces the default provider list. Include the SIWE entry. |
| `S3RCH_SIWE_POLICY` | Server-only JSON: `allowed_hosts`, `allowed_origins`, `contract_chain_id` (1 only), optional `rpc_url` (HTTPS). Omit to preserve the built-in host policy and public mainnet RPC. Invalid configured policy refuses login. See [SIWE deployment policy](identity.md#siwe-deployment-policy). |
| `S3RCH_STARTUP_ORGANIZATION_SLUGS_PATH` | no | unset | no | Absolute path to a JSON array of startup organization slugs. When set, the pack must still include the built-in default slugs (`example`, `hyperme.sh`). Omit to use that default pack only. |
| `S3RCH_LOGIN_PROVIDER_ISSUER_MOVE` | no | unset | no | `<provider id>:<issuer>` pairs, comma-separated, approving a pinned issuer move. Remove it after the next successful login. |
| `S3RCH_OAUTH_CLIENT_ID` | no | `s3rch-web` | no | Client id for the single default OIDC provider. Public PKCE. No client secret. |
| `S3RCH_OAUTH_ISSUER` | no | unset | no | Issuer for that default provider. Unset, and with `S3RCH_LOGIN_PROVIDERS` unset, means SIWE only. |
| `S3RCH_OAUTH_WALLET_URL` | no | unset | no | Optional HTTPS URL the default provider calls to read a bound wallet. The access token is dropped after that read. |
| `S3RCH_SPANOPTICON_TENANT_ID` | bootstrap validation only | unset | no | Legacy bootstrap helper validates the UUID. Release promotion preserves the existing App Service `SPANOPTICON_TENANT_ID`; it does not rewrite it. |
| `S3RCH_TERMINAL_SEA_PUBS` | CI only | unset | no | Comma-separated SEA public keys for the terminal-serving router fixture ACL snapshot stub. Not a runtime setting. |
| `S3RCH_TERMINAL_ACL_SNAPSHOT` | CI only | unset | no | JSON overlay merged into the terminal fixture SociACL snapshot so built-server CI exercises the ACL floor CAS transport. Not a runtime setting. |
| `S3RCH_UPLOAD_FIXTURE` | CI only | unset | no | Select `meme`, `audio`, or `video` for a prepared-file private-upload browser contract; unset runs the ordinary upload fixture. Not a runtime setting. |
| `S3RCH_GRANTED_FIXTURE` | CI only | image | no | Select `image`, `audio`, or `video` for the synthetic Granted playback and cleanup browser contract. Not a runtime setting. |
| `S3RCH_ROOM_MEDIA_FIXTURE` | CI only | audio | no | Select `audio` or `video` for the synthetic signed-room reference playback and cleanup browser contract. Not a runtime setting. |


## Session secrets and squad forums

| Setting | Required | Default | Secret | What it does |
| --- | --- | --- | --- | --- |
| `S3RCH_SESSION_SIGNING_KEY` | yes in production | development fallback when unset and not production | yes | HMAC key for session and nonce cookies until asymmetric session tokens land. Minimum 32 characters. |
| `S3RCH_MEDIA_SIGNING_KEY` | yes in production | development fallback when unset and not production | yes | Separate HMAC key for public feed media and conversation ticket signing. Minimum 32 characters. |
| `S3RCH_SERVICE_CREDENTIAL` | for ACL backend | unset | yes | Single infrastructure credential for ACL statement reads/writes and identity replay consume. Replaces the retired per-hop API keys. |
| `S3RCH_SQUAD_ROSTER_CREDENTIAL` | after the Squad roster cutover | falls back when unset | yes | Server credential for Squad record and delegation operations. The deploy workflow supplies it through a dedicated Key Vault reference. Signup, its ACL witness, and identity replay use the service credential. |
| `S3RCH_SITE_ORIGIN` | optional | unset | no | Canonical HTTPS site origin for session CORS and browser clients. When unset, the app infers it from `S3RCH_GUN_HEALTH_URL` (peer health URL host) or `S3RCH_RELEASE_COLOR` (`test` → `https://test.s3r.ch`, production aliases → `https://s3r.ch`). This does not enable a site-wide forum witness policy. |

### Outbound publisher ownership

`MASTODON_OUTBOUND_OWNER` and `NOSTR_OUTBOUND_OWNER` name the stable SociACL
genesis principal. Update a setting that uses a rotated account's current SEA
key before deploying this release. Startup checks the configured identities
against the owning ACL source and reports invalid setting names. An unavailable
source gets a separate status. See [Mastodon outbound](mastodon-outbound.md) and
[Nostr outbound](nostr-outbound.md).

### Public feed storage migration

| Setting | Required | Default | Secret | Meaning |
| --- | --- | --- | --- | --- |
| `S3RCH_FEED_STORAGE_API_KEY` | for Spanopticon | unset | yes | Dedicated server-only `storage:records:read` and `storage:records:write` key. Never use the media or Oracles key. |

Setting all three remote values selects Spanopticon even without an explicit
backend. Startup restores its authoritative named record; when absent, it
conditionally imports the existing local snapshot. Invalid or unavailable remote
state leaves the last local public snapshot available and blocks replacement.
Successful remote commits precede updates to the derived local file and Gun graph.
A conflict reloads remote state and fetches fresh source windows before retrying.
The migration does not delete legacy data or remove existing Azure grants.

The peer listens immediately from its local snapshot while remote restoration
runs. Refreshes wait for that restore to finish. Adoption intent is saved before
any first remote write, so a crash cannot cause a later deleted record to be
reimported from old disk. Authoritative records carry active windows, not an
unbounded history of retired IDs; each peer durably retains its own body-free
retirement set and also retires local rows absent from the authoritative snapshot.

### Optional self-hosted Blob records

| Setting | Required | Default | Secret | Meaning |
| --- | --- | --- | --- | --- |

Self-hosted installations may set the backend to `azure`, the two values above,
and the tenant ID. They use server-side DefaultAzureCredential (for example a
managed identity with access limited to that container). Spanopticon origin and
API-key settings must be absent. Mixed or incomplete provider settings fail
closed. Fyber's hosted tenant continues to use the `spanopticon` backend.

## Release diagnostics

| Setting | Purpose |
| --- | --- |
| `S3RCH_RELEASE_COLOR` | Optional `blue`, `green`, `test`, or `production` label for error records. |
| `S3RCH_TEST_ORIGIN_ID` | TEST Container Apps only. The existing per-origin Key Vault reference used to authenticate the Cloudflare ingress header for web HTTP and Gun WebSocket traffic. |
| `S3RCH_UPSTREAM_VERSION` | Optional semantic version of the configured canary plane, for browser crash attribution. |
| `S3RCH_UPSTREAM_COLOR` | Optional upstream `blue`, `green`, `test`, or `production` label. |

These labels do not select a release, route traffic, or change session keys.

| `S3RCH_GUN_HEALTH_URL` | Operator-configured HTTPS peer `/api/health` or public `/_peer/api/health` probe. No credentials, query or fragment. |


### First-party experiment events

`APPLICATIONINSIGHTS_CONNECTION_STRING` selects the existing App Service Azure
Monitor Application Insights resource for manual experiment events. The adapter
accepts its instrumentation key and public Azure ingestion/live endpoint fields.
It sends explicit event envelopes with a two-second timeout, no redirects, and
at most eight concurrent requests. No SDK background diagnostics or request
metadata are collected. Invalid or missing configuration drops telemetry without
failing the application request. Accepted ingestion does not guarantee query visibility.


### Startup linked login

This optional flow is disabled by default and consumes the private canonical
startup deployment envelope shared with Spanopticon. `STARTUP_IDENTITY_CONFIG_FILE`
points to an owner-private regular file containing canonical JSON (sorted keys,
compact separators, ASCII escapes and trailing newline), produced by the shared
`controlplane_identity.startup` validator. No private SEA key enters this file.

| Setting | Meaning |
| --- | --- |
| `S3RCH_STARTUP_GITHUB_MEMBER_CONFIG` | Private Infra mapping for the TEST GitHub member. Use the dedicated TEST Auth endpoint and leave the operator configuration file unset. |
| `S3RCH_STARTUP_LOGIN_PROVIDER` | Existing configured OIDC provider ID; issuer and client ID must match the private owner broker settings. |
| `S3RCH_STARTUP_AUTH_URL` | Explicit HTTPS Auth endpoint ending in `/auth/startup/identity`; redirects are refused. |

The linked-credential cookie lasts five minutes and carries no access token.
It confirms the configured broker account, not permission for a mesh action.
The browser must already hold the matching SEA key; this flow never creates or
rekeys it. Wrapped keys must be unlocked through the existing key controls.
Organization metadata does not replace current SociACL Check or owner API checks.
The ordinary wallet/OAuth path remains separate. Nothing enables this flow from
public request parameters or from an email match.

### Identity replay storage

| Setting | Default | Purpose |
| --- | --- | --- |
| `S3RCH_IDENTITY_REPLAY_BACKEND` | Unset | `spanopticon` enables the dedicated consume-only replay API. All four settings are required together; partial/unknown values fail closed. Unset preserves the existing pilot store. |
| `S3RCH_IDENTITY_REPLAY_ORIGIN` | Unset | Fixed HTTPS storage gateway origin, with no path or alternate port. |
| `S3RCH_IDENTITY_REPLAY_TENANT_ID` | Unset | The s3r.ch storage tenant UUID. |

Challenges bind to the backend origin, tenant and issuer namespace. Challenges
issued for the old store cannot be exchanged against the new store, or vice
versa, including mixed-version rollout. Existing session tokens keep their
wire contract. Switching storage requires a fresh challenge; no live replay
state is copied or reset. Do not delete/restore the active replay prefix.
This moves only challenge replay state; Squad ledger/assignment storage remains
a separate migration. Runtime activation waits for its dedicated credential.

### Trusted signed statement source

| Setting | Default | Purpose |
| --- | --- | --- |
| `S3RCH_AUTHORITY_BACKEND` | Unset | `acl` selects the independently provisioned ACL owner source. An enabled Squad without `acl` fails closed, including old `legacy` settings. No Blob or assignment-journal fallback exists. |
| `S3RCH_STATEMENT_SOURCE_ORIGIN` | Unset | Fixed HTTPS gateway origin, without path, credentials or alternate port. |
| `S3RCH_STATEMENT_SOURCE_TENANT_ID` | Unset | The s3r.ch tenant UUID bound by the ACL owner. |
| `S3RCH_STATEMENT_SOURCE_SCOPE` | Unset | Explicit operator-provisioned graph scope; never selected by a browser. |

All four source settings are required when the ACL backend is selected. Source
errors never cause an append retry or a fallback to the legacy journal. A changed
fence requires a fresh snapshot and authorization. The server preserves the
original evaluation time and the ACL owner rechecks it at the atomic commit.

The source requires independently admitted identity history, explicit new-graph
provisioning and protected freshness storage. Neither importing Gun records nor
setting these variables establishes completeness. Provisioning must not enroll
existing peer histories as exclusively owned from genesis. No credential or
source binding is created by s3r.ch configuration.

ACL mode routes authority, statement admission, media checks and readiness reads
through that one source. It requires the separately configured Spanopticon
identity replay backend and does not construct a Blob ledger or replay store.
Legacy assignment mutations return unavailable in this mode; they cannot write
a second authority journal. Existing session wire formats remain unchanged.

The application no longer exposes `/api/squad/pilot/*` or site-wide
`/api/site/*` forum ACL (`503 site-forum-acl-retired`). Retired settings such as
`S3RCH_FORUM_AUTHORITY`, `S3RCH_SQUAD_PILOT` and
`S3RCH_AGENT_SESSION_CONFIG` are retired. Agent admission uses SociACL
owner-signed delegations from the existing tenant ACL source.

SEA-owned squads use `/api/squad/*`. Each forum’s authority is the owner’s SEA
public key: an `object` row on the forum id, plus `see` / `post` grants the owner
signs in SociACL Check. There is no deployment JSON for witness keys or pinned
issuers. `POST /api/squad/create` admits a signed bootstrap from the authenticated
owner; statement and authority handlers take `forumId` and `owner` from each
request and verify them against the current ACL snapshot.

When `S3RCH_AUTHORITY_BACKEND=acl`, the web process configures the HTTPS
statement client with the existing origin, tenant, scope and service credential.
The bound ACL PostgreSQL statement source holds the durable owner-chain floors.
Startup validates the client configuration locally. Protected requests fail closed
when the ACL floor cannot be read or advanced.

Sessions use only `/api/identity/sea`. There is no squad session alias and no
wallet-keyed session route.


### Native agent identity

`POST /api/identity/agent/challenge` takes the minted `forum` ID, the
delegation ID and sorted requested scopes. The exchange request supplies
the same `forum`, challenge and agent SEA signature. The issuer checks the
owner-signed delegation nonce against the requested forum before issuing a
challenge or bearer. The exchange returns a bearer without browser cookies.

The issuer reads the delegations collection through the existing ACL
origin, tenant and scope using `S3RCH_SQUAD_ROSTER_CREDENTIAL`. Sites awaiting
the cutover use their existing delegation credential until that setting is
present.
The same tenant supplies Spanopticon identity replay. Every protected consumer
checks the required scopes and the current ACL for the returned agent principal.
Forum consumers also check the delegation's forum binding. The delegating owner's
object grants remain with the owner.


### Private media sharing preparation

The fixed-owner media proxy accepts `share-view` with only `{object, reader}`.
It validates the protected plan's grants, selected bindings and projected direct
ACL snapshot before returning it. `prepareShare` signs those exact grants using
the held unlocked identity and refuses if the session locks during the request.
No grant is published by preparation; it neither enrolls a reader nor activates
storage. The signed plan must be retained in encrypted recovery storage before
publication, followed by the matching epoch and recipient wraps. Full sharing
publication and UI remain separate work under #301.

Sharing recovery uses a separate encrypted IndexedDB journal and an exclusive
browser lock. All signed grants, the next epoch and opaque reader wraps are saved
before access changes are submitted. Resume compares exact retained values through
`share-state` and refuses competing changes. The UI keeps an incomplete operation
as pending, including during the one-hour epoch settlement or a future grant.
Closing the page does not undo accepted changes. Recovery stores no plaintext
file or raw file key; identity changes clear the visible sharing controls.

Sharing publication uses `share-check` and retains the exact returned fence for
the following write. It never refreshes the owner view between comparison and
publication. Concurrent state changes refuse instead of rewriting a stale plan.

Stop sharing also uses encrypted recovery: `unshare-view` cancels the selected
recipient while preparing the remaining readers for the next epoch. The removed
reader receives no new wrap. The cancellation can take effect before settlement;
remaining access can be pending until the saved epoch and statuses are ready.

### Contacts

| Variable | Required | Purpose |
| --- | --- | --- |

### Existing identity device transfer

`S3RCH_DEVICE_TRANSFER_CONFIG` is a server-only JSON object with `v:1`,
`scope:{sourceOrigin,destinationOrigin,application,tenant,audience}`, `auth`,
`acl`, and `provider`. Both origins must equal this site's HTTPS origin;
application is `s3r.ch`, tenant is the configured UUID, and audience must match
Auth and ACL. `auth` ends `/auth/sea-device-link/v1/`; `acl` ends
`/api/v1/acl/sociacl/device-transfer/`. `provider` selects an existing configured
OIDC provider. Missing or invalid configuration disables device transfer.
Register `/api/identity/device/callback` on that provider's existing client and
provision ordinary person authorization for `auth:device:transfer` and
`acl:identity:transfer` in the owning plane. No browser action grants these scopes.
The transfer-specific PKCE flow keeps its bearer encrypted in a five-minute
HttpOnly cookie; ordinary wallet/OAuth cookies are never treated as that bearer.
See [device transfer](device-transfer.md) for storage and acceptance boundaries.

### Complete linked-credential authority

to an absolute owner-only, single-link regular file (at most 64 KiB). The file
uses compact recursively sorted-key JSON plus a final newline. Its exact fields
are `version: 1`, `origin` (this deployment's canonical HTTPS origin), `source`,
`trust`, `walletChainIds`, and `oidc`.

`source` contains `origin` (ACL HTTPS origin), `tenant`, `source` (the configured
whole authority UUID), and `apiKey` for its private service subject. `trust` holds
locally configured `jwks`, SIWE `policy`, and `pinnedIss` array. `oidc` is an array
of exact `issuer`, `clientId`, `tenant`, `tenantClaim`, `jwks` records. Provider
verification uses those local keys; neither ACL response keys nor browser data can
install witness trust. Duplicate issuer/tenant bindings refuse configuration.

This wires ACL #189's complete credential domain into the existing linked SEA
challenge/exchange issuer. It is not an owner-only history export and does not
create identities. Missing configuration keeps linked login unavailable. Source
scope, complete histories, candidate inclusion, revocations and current keys are
checked again by shared SociACL helpers. Responses cannot omit a candidate present
in the complete history or replace configured witness keys. The existing replay
backend and one-time challenge consumption remain required.

Auth #69's provider orchestration and #583's restoration browser flow are separate
consumers. This setting alone does not activate them, provision credentials, or
register reader cases. No private file is included in the image or this repository.



rotation requests and exact readback through the existing device-person session.
It also permits signed recovery promotion when recovery storage is enabled.
The ACL service separately requires its configured subject binding, rotation
scope and publication flag. Neither setting creates identities, issues a browser
session, registers readers or sends private key/passphrase material to a server.

### Browser services

The public service collection URLs and token model are described in [Static client](features/static-client.md).

Public feed gateway endpoints are optional absolute HTTPS URLs on a separate origin. Configure `NEXT_PUBLIC_FEED_MEDIA_URL`, `NEXT_PUBLIC_LIVE_URL`, `NEXT_PUBLIC_CONVERSATION_URL` and `NEXT_PUBLIC_INGEST_URL` only for published Spanopticon operations. The gateway owns source admission, playlist rewriting and CORS. Without media configuration the UI offers original links.
