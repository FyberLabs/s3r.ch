# Sign-in: account session, enrollment, and wallet

A person has one SEA principal. Wallet addresses and Keycloak accounts are
linked credentials; neither a checksummed wallet address nor a Keycloak subject
is a Check owner. Feed ownership, grants and authenticated forum operations use
the SEA identity in
[identity.md](identity.md#current-ownership-model-277-443-444).
Changing a credential must not create an identity or merge two existing
identities.

This page is the single description of how the **static site** authenticates
today. Build settings, redirect registration and TEST CI details stay in
[static client](features/static-client.md). Implementation:
`lib/identity/browser-login.ts`, `lib/identity/browser-enrollment.ts`.

## Account session (IdP-wrapped PKCE)

The UI entry point is **Sign in with your account** (`startLogin` in
`browser-login.ts`). That is the only path that establishes the in-memory
account session and bearer token used for Spanopticon API calls.

1. The browser creates a single-use PKCE verifier, state, and nonce, stores them
   in `sessionStorage`, and redirects to `NEXT_PUBLIC_OIDC_ISSUER` (Keycloak
   realm layout) with client `s3rch-web` and an exact return URI from
   `lib/identity/pkce-redirect.ts`.
2. After the IdP returns an authorization code, the browser exchanges it at
   `/protocol/openid-connect/token`, verifies the ID token (RS256, audience,
   nonce, short max age), and keeps the access token in memory only. Nothing is
   written to Gun or a long-lived cookie.
3. If the ID token already carries `principal` and `currentKey`, the browser
   parses an `IdentitySession` and, when possible, reloads the matching SEA key
   pair from IndexedDB (`s3rch-oidc-keys`) via `restoreKey`.
4. If those SEA claims are missing, the browser calls the control-plane auth service at
   `NEXT_PUBLIC_SEA_AUTH_ORIGIN` (`/auth/sea/challenge` and `/auth/sea/complete`)
   with the access token. It generates or reuses a local P-384 SEA pair, proves
   possession to the service, and then treats that public key as the session
   principal. A returning account must present the same browser-held key
   (`Original device required` when the service already mapped a different pub).

Reloading the page requires sign-in again. Sign-out clears memory state and
broadcasts across tabs; it does not recover a lost local SEA key.

Microsoft, GitHub, and Google reach this flow through Keycloak brokers on the
same realm. s3r.ch is a public OIDC client of that IdP, not a second
Keycloak deployment.

## Ethereum wallet on the site

Wallet connect (wagmi: injected, Coinbase Smart Wallet, optional WalletConnect)
is **separate** from `startLogin`. It does not talk to Keycloak or
`NEXT_PUBLIC_SEA_AUTH_ORIGIN` for the account session.

After a PKCE session exists, the connected wallet supports mesh-key storage and
recovery: local SEA pair creation or reuse (`lib/identity/mesh.ts`), SIWE-backed
link statements, passkey wrap, paper backup, operator-binding export, and
held-claim lookups gated on session. Those SIWE messages prove possession of an
address for those features; they are not the account-session issuer.

## Wallet on the IdP login page

When Keycloak offers **Sign in with Ethereum** on the realm login form, the
person still completes PKCE back to the site and the same enrollment steps as
a password login. Spanopticon’s TEST fixture
[`static-parity.mjs`](https://github.com/hyperme-sh/spanopticon/blob/main/scripts/test_vm_nightly/static-parity.mjs)
exercises both password and SIWE issuer paths against `https://test.s3r.ch`.

## Direction (wallet and IdP parity)

Platform direction for sessions and squads is in the Hypermesh design paper:
[S3RCH and Squad sessions](https://github.com/hyperme-sh/docs/blob/main/design/v0-plus-design-paper.md#d12-s3rch-and-squad-sessions).
Wallet sign-in and IdP logins (Keycloak on Spanopticon or a third-party IdP)
are being brought to parity. IdP users will be encouraged to add a wallet, and
IdP accounts and wallets will be bindable to the same SEA principal without
splitting identity.

## Historical server flows

Removed site handlers previously handled backup credential and startup
callbacks. The sections below document those earlier contracts only.

The startup callback is a separate flow for an independently declared existing
SEA identity. Its mapping and broker metadata are not general signed-link login
proofs. The operator's reciprocal wallet/SEA declaration likewise establishes
only its fixed startup binding; it does not admit a Keycloak login or enroll an
account into an ACL history source.

## Signed-link login (#444)

`createIdentitySessions` is the single SEA-session issuer. Its
`/api/identity/sea/linked-challenge` and `linked-exchange` handlers verify the
SociACL signed-link contract and issue the same five-minute SEA-subject session
used by existing-key login. Credential cookies cannot substitute for this session.

OIDC admission requires all of the following:

- A trusted source enumerating every eligible link for the exact issuer, tenant
  and subject, with authenticated current histories and revocations. Zero or
  multiple eligible identities refuse login.
- A fresh ID token from the configured issuer and verification key resolver,
  with the exact client audience, tenant claim and subject. Email and display
  names are not account selectors.
- The linked challenge nonce and an `auth_time` no earlier than that challenge,
  plus the matching browser challenge cookie and origin. Replay, expiry,
  revocation and key changes are checked by the issuer.

The hosted linked endpoints currently return `503 linked-identity-unavailable`:
no complete owning credential/history source is installed. The existing backup
OAuth callback does not yet orchestrate this fresh challenge-bound OIDC exchange.
A historical local wallet export, a startup mapping or a boolean configuration
flag cannot fill either gap. The linked-wallet browser controller is implemented,
but provider event wiring and session UI integration remain separate work.

See [signed-link admission](linked-session-admission.md) for the implemented
verifier, browser controller, source bounds and isolated CI coverage. Lost-key
recovery additionally needs the shared recovery policy and authenticated rotation
publication contract; login does not reconstruct private keys. #444 remains open
until its remaining source, provider and recovery integration is implemented.
