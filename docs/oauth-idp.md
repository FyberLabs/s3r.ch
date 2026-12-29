# Sign-in: wallet and IdP-wrapped PKCE

A person has one SEA principal. Wallet addresses and Keycloak accounts are
linked credentials; neither a checksummed wallet address nor a Keycloak subject
is a Check owner. Feed ownership, grants and authenticated forum operations use
the SEA identity in
[identity.md](identity.md#current-ownership-model-277-443-444).
Changing a credential must not create an identity or merge two existing
identities.

This page is the single description of how the static site authenticates. Build
settings, redirect registration and TEST CI details stay in
[static client](features/static-client.md).

## Wallet sign-in

The browser connects an Ethereum wallet through wagmi (injected, Coinbase Smart
Wallet, and WalletConnect when `NEXT_PUBLIC_WC_PROJECT_ID` is set at build time).
Sign-in uses EIP-4361 Sign-In with Ethereum. The session subject is always the
checksummed chain address, including ERC-1271 smart accounts.

After SIWE, the browser holds a local SEA signing and encryption pair in origin
IndexedDB, bound to that address with a wallet-signed link statement. Gun mesh
keys stay on the wallet that signed the link. Linked credentials do not mint a
second graph identity.

Wallet sign-in is the primary path on `/feed` and across the app. It is not
replaced by OAuth.

## IdP-wrapped PKCE

Microsoft, GitHub, Google and Hypermesh sign-in use Spanopticon Keycloak on the
`controlplane` realm. The public browser client is `s3rch-web`. s3r.ch is a
client of that IdP, not a second Keycloak deployment. Broker aliases are
`microsoft`, `github` and `google`; upstream OAuth callbacks stay on the
Keycloak host.

The static client runs authorization code flow with PKCE (S256) entirely in the
browser:

1. Create a single-use PKCE verifier and challenge.
2. Redirect to the issuer with the exact return URI for the page that started
   sign-in (`lib/identity/pkce-redirect.ts` registers both trailing-slash forms
   of each SPA path).
3. Validate the returned ID token against issuer keys (`NEXT_PUBLIC_OIDC_ISSUER`).
4. Keep the short-lived bearer token in memory only. Never write provider tokens
   to Gun or a cookie.

The ID token must carry valid SEA `principal` and `currentKey` claims when the
account is already enrolled. An OAuth session alone does not own Gun objects or
forum writes until the account links to the same SEA principal as a wallet
sign-in.

Secondary **Continue with …** controls are credential doors, not a separate
owner id. The Hypermesh wallet handoff may suggest connecting an already bound
wallet; accepting or declining does not create a SEA key or change object
ownership.

## First enrollment after PKCE

When the ID token has neither SEA signing claim, PKCE establishes the Keycloak
account first. The browser then requests an account-bound challenge from
Spanopticon Auth at `NEXT_PUBLIC_SEA_AUTH_ORIGIN`, generates a local SEA pair,
and submits only its signing public key with the challenge signature. A
previously enrolled account requires its original key. Authentication alone does
not enable graph operations; clearing site data loses the local key and the
service cannot recover it. See
[the enrollment contract](https://github.com/hyperme-sh/spanopticon/pull/251).

Reloading the page requires sign-in again. Missing or invalid claims fail closed.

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