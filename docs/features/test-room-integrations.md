# TEST room integrations

The [TEST VM spec](https://github.com/hyperme-sh/spanopticon/pull/262)
follows the [Plane handoff model](https://github.com/hyperme-sh/docs/blob/main/architecture/delivery-shapes.md).
Signed-in TEST users can request their own room subscription, inspect recent event
types and unsubscribe. Simulated access concerns a fresh disposable fixture only.
It never unlocks chat or content. All calls use the existing PKCE browser session.
The social client exposes separate consent, revoke and post operations for three
destinations. No posting controls are active until account linking and fixture
transports exist. No webhook receiver or signing material runs in the browser.
