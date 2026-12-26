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
