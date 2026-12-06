# Room meeting transport

The room video call uses `controlMeetingTransport` for one WebRTC peer
connection and its dedicated local capture tracks. Both participants enter the
other principal and opt in to camera and microphone capture. The [signaling
route](meeting-signaling-contract.md) supplies the authenticated two-person
lease through the declared Squad backend. The same authenticated mailbox carries the SDP and
ICE candidates, including candidates gathered after the initial description. Users may opt in to TURN.

The eventual signaling adapter must bind both participants to the room and
meeting, check current admission, supply a fixed expiry, and synchronously notify
revocation or identity changes. The controller checks admission before and after
asynchronous statistics reads and at most every second while the tab is running.
Suspended tabs cannot provide a real-time revocation guarantee; the signaling
owner must define enforcement independently of browser timers. Renewal requires
a new authorized connection; changing the input deadline does not renew one.
The one-second room graph and TURN credentials are not durable admission.

Only `connectionState === "connected"` produces a connected state. The path is
derived from transport `selectedCandidatePairId` and its successful pair's local
and remote candidates. A relay candidate produces `relayed`; complete known
non-relay candidates produce `direct`; incomplete statistics remain `unknown`.
An arbitrary successful candidate pair is not proof of the selected path.
See the [WebRTC statistics specification](https://www.w3.org/TR/webrtc-stats/).

Revocation, expiry, clock rollback, or explicit close removes listeners, closes
the peer and stops all owned tracks. Do not share those tracks with another
connection. Late statistics cannot restore a closed connection. Observer states
contain no SDP, ICE addresses, TURN credentials or participant identifiers.

PR CI checks the client contract and the signaling handler. The current room
UI supports a single two-person call for the fixed lease of up to 30 seconds.
Scheduled two-browser coverage and bounded peer redistribution for broadcasts
remain open under #153 and #569.
