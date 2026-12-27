# Oracles and synthetic access on TEST

See [TEST room integrations](features/test-room-integrations.md) for the
current signed-in forum controls. The static site sends the user's PKCE
access token to Spanopticon Edge. It has no server routes, tenant credentials
or payment provider integration.

- [Public attestation sample](features/test-room-integrations.md#public-attestation-sample)
  queries the Oracles mock registry. A missing sample gives no authority.
- Synthetic access obtains an intent and a matching temporary receipt for a
  disposable resource. The receipt grants no access to room contents.

The static browser parity job in Infra exercises these controls on TEST.
