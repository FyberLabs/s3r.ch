# TEST room integrations

The [TEST VM spec](https://github.com/hyperme-sh/spanopticon/pull/262)
follows the [Plane handoff model](https://github.com/hyperme-sh/docs/blob/main/architecture/delivery-shapes.md).
On the TEST forum, signed-in users can request their own room subscription, inspect recent event
types and unsubscribe. Simulated access concerns a fresh disposable fixture only.
It never unlocks chat or content. All calls use the existing PKCE browser session.
The social client exposes separate consent, revoke and post operations for three
destinations. In TEST, choose a synthetic account by destination, explicitly
allow a five-minute simulation, capture a sample or revoke permission.
The browser only retains the random grant reference in session storage.
Provider credentials and webhook signing material never enter the client.

## Public attestation sample

On the TEST forum, open **Room updates and TEST fixtures** and choose
**Check sample attestation**. The client sends the fixed public subject
`s3rch-test-sample` and kind `public_attestation` to
`POST /api/v1/oracles/v0/attest` through Spanopticon Edge. The existing
signed-in session supplies the Bearer token. The [Oracles contract](https://github.com/hyperme-sh/oracles/blob/main/docs/features/browser-attestation.md)
requires `oracles:attest`. Edge supplies the tenant.

The control distinguishes a matching mock observation from a missing sample.
A failed request or inconsistent response gives a generic failure. The sample
uses no room contents, wallet credentials or live chain data and grants no access.
