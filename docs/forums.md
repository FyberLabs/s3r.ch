# Squad forum

## Identity and authority

The current identity model is one SEA principal per person. Linked wallets and
Keycloak accounts are credentials, never Check owners. Feed and user ownership,
see-grants, Granted inboxes and authenticated forum ownership use exact SEA keys.
The shared session issuer accepts existing-key possession and has a replay-bound
signed-link admission path; hosted signed-link admission remains unavailable
without a complete authenticated owning source. No login creates or merges an
identity, reconstructs a key, or grants object access. Delegated agent tokens
retain their explicit scopes and cannot fall back to human owner cookies.
Historical wallet-owned records remain stored without authorizing wallet access.
See [the current identity contract](identity.md#current-ownership-model-277-443-444)
and [signed-link admission status](linked-session-admission.md). Older wallet-era
implementation descriptions below are historical where they describe ownership.


`/feed/squad` is the squad board: contributor tiles, chat, and a drawer. Without a squad it shows an unset prompt; creating or joining a squad is coming soon.

The live drawer uses [authenticated child records](forum-drawer.md) for subtasks,
updates, prompt attribution and artifact references. Missing evidence remains
status-only; unauthenticated child detail is never shown as live data.

## Forum shell

Forum layout defaults to Tiles. Choose Tabs to show one open forum at a time,
with its tab strip on the top, left or right. The Squad shell shows its current
forum. On the forum desk, the strip lists your channel and channels shared with
you. Use arrow keys along the strip, or Home and End, to switch forums.

The shared shell presents the SEA identity, linked credentials and alarm above
forum navigation, the main view and a conversation/links column. Board and List
use the same severity-sorted roster and state/text filters. Either view opens
the same drawer. On desktop Chat stays beside the board or list; on mobile the
Chat control switches to the conversation, and Reply in chat still closes the
drawer. The overflow menu contains Memory map, Reports and Messages.

The + Create forum menu lists Business, Squad, Fleet, Command and Custom. Creation
is disabled until authenticated admission exists; choosing a template cannot
create a local substitute or grant access. In the Squad preview, use the Command / Fleet / Squad navigation to move between
boards. The parent boards count contributors who need help or are in emergency.
From a contributor drawer, escalate an open need to Fleet. On the Fleet board,
an emergency can be forwarded to Command. Withdrawing from Fleet removes it
from both boards. Closing or revising a need retires its previous escalation.
In the Squad preview, a contributor with a mesh key can use Post report in chat.
Open Reports to see report-tagged statements and choose which to send to Fleet.
Fleet can forward a selected report to Command. Withdrawing from Fleet removes
it from both boards. Replaced and retracted statements lose their forwarding
selection. These selections last for the current visit in the browser preview.

On a connected live Squad, Reports shows report-tagged statements from the
readable transcript. The authenticated session key must resolve to a current
reader with see access on both the Squad and the statement. The author must
still have direct see and post rights on the signed statement. With no configured parent forums, live Reports is read-only.

To enable forwarding, add an optional `reportParents` object to the deployment
forum-authority configuration. Its `fleet` and `command` entries each contain a
`forumId`, stable `owner`, and display `label`.
All three must be distinct admitted forums in the site ACL authority ledger.
Configure signed ownership and the desired see/post grants in that ledger.
Setting a forum ID grants no access.

Use Reports on the live Squad to send an admitted report to Fleet, then open
Fleet to send it to Command. The sender needs see on the report and every
forum along that path, plus post on the destination. The reader needs current
see on the same path. The original author's rights and each forwarder's
rights and signing key are rechecked when displaying the report.
`fleetForward` and `commandForward` are signed references on the existing Gun
statement. The report body stays on its source row. A changed report requires
a new Fleet signature, and a changed Fleet signature requires a new Command
signature.

On the live Board, choose Command, Fleet or Squad to see the signed updates for
that destination. An open need can be escalated to Fleet. Only emergencies can
continue to Command. The forwarding writer can withdraw a reference. Replacing
a source revision or withdrawing the Fleet hop also removes its Command entry.
Needs and emergency counts use the entries visible at that destination. The
unread count tracks visible report revisions, with Mark read scoped to the
viewer and destination in this board session.

Links & Messages reserves the right-column surface for directed messages,
situation reports and skill publishes. No source is connected yet. Shared memory,
roadmap, ledger and directed-message views show explicit unavailable states and
mount no data. Wiring a source requires current destination Check permission;
navigation, labels and an empty panel do not supply that permission. This shell
does not enable live squad coordination or change the separate `/forum` page.

## Tile layout

The board chooses its column count from the space left beside the side panels.
Tiles have a 14rem minimum width when space permits and use one fluid column on
narrower screens. They grow with their content rather than using a fixed height.
The last prompt wraps in full above a separate progress and vitals footer;
heartbeat, battery and link each occupy a labeled cell. Long unbroken text can
wrap without widening the board. Auto shows robot vitals, Full shows all vitals,
and Dot hides the numeric cells. Opening a tile still shows its drawer.

This is the real-UI layout for the ROVER-1 density issue; it does not require
modifying the separate concept mock.

## Current isolation boundary

Public check-vector SEA pubkeys remain in shared forum test vectors with known
private scalars for unit tests only. Product sessions and live coordination do not
apply a deny-list to them; Check and signed ACL evidence remain the gates.
Operator provisioning for the new site ACL secrets is tracked in
[FyberLabs/infra#3860](https://github.com/FyberLabs/infra/issues/3860).
Product UI does not import the synthetic roster in `forum-coordination-test-vectors.ts`.
`PILOT_MESH_ENABLED` is hard-disabled: the unset public route does not mount a
fixture board. Live squads require a separate owner, `ForumAuthorityProvider`
evidence, and owner-signed ACL ingestion.

The contract and receive-path descriptions below document the retained,
unit-tested implementation. Unauthenticated primary ACL ownership and grants fail
closed for every object; there is no unsigned fallback.

Identity is the GunDB SEA pubkey. A wallet and a Panopticon OAuth subject are linked header credentials. They are not the forum principal.

Squad display names are **not** SociACL `object-set` rows. An owner signs `s3rch-forum-meta-v1` metadata (`label`, `issuedAt`, `seq`, `stated`) with the same OSF1 owner-chain sign-off used for drawer children and publishes **append-only** rows under `s3rch/forum/<forumId>/meta/<seq>` (never overwritten in place; readers take the highest `seq` whose OSF1 verifies against the forum owner's current SociACL key). Postgres is reserved for the forum owner-chain floor store only (`S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL`); display-name rollback protection is entirely on the graph. Server runtime reads use a Gun **peer client** to the site `/gun` relay (not local radisk); every label read verifies OSF1 and owner **before** monotonic `seq` comparisons. Forged or unverified rows are ignored and do not block owner updates. Self-claimed `issuedAt` is display metadata only — backdated, zero, far-future, or retired-key meta falls back to `Squad`. Create requires `seq === 1`; renames and post-rotation re-signs use `POST /api/squad/meta` with `seq = prior + 1`. After owner key rotation the owner must **re-sign** meta with the new key; until then the label stays `Squad`. Create uses an acknowledged Gun put with timeout (503 when relay is down). Same-owner create is idempotent only for an identical label. SociACL continues to enforce forum ownership and grants only.

Since #745, room presence and feed overlays use the SEA session **principal**, not a wallet session address. Wallet-linked presence rows are intentionally dropped; unsigned or wallet-era presence nodes are not admitted on the Squad path.

The [recovery-history verifier](forum-recovery-history.md) authenticates raw
identity evidence and exposes an exact-time authority provider. Production
snapshot completeness and provisioning remain prerequisites for live access.
The [authority integration](forum-authority.md) connects signed ownership, direct
grants and jointly signed group membership to Squad offer and acceptance gates.

## Souls

```
s3rch/forum/<forumId>/meta/<seq>                                  → append-only owner-signed squad display name revisions (not in ACL snapshot rows)
s3rch/forums/<forumId>/agents/<seaPubkey>                         → status
s3rch/forums/<forumId>/needs/<needId>                             → need
s3rch/forums/<forumId>/needs/<needId>/offers/<offerId>            → offer, owned by the helper
s3rch/forums/<forumId>/alarm                                      → pinned alarm
s3rch/forums/<forumId>/template                                   → distinct-principals | role-labels
s3rch/forums/<forumId>/roles/<roleToken>/<seaPubkey>              → membership
s3rch/forums/<forumId>/agents/<seaPubkey>/subtasks/<objectId>
s3rch/forums/<forumId>/agents/<seaPubkey>/updates/<objectId>
s3rch/items/<item key>                                            → chat item
```

The SEA pubkey is one Gun segment. It contains a dot. Do not split that segment on `.`.

Chat is a tagged item. The tag is `forum:<forumId>`. There is no separate chat soul. A hop, a hint, a status node, and a chat tag do not mint a grant. The destination runs Check again.

## Offers

Anyone Check see allows on the need may post a live offer (`stated` 1). That does not set the need to `stated` 0. The offer soul is `s3rch/forums/<forumId>/needs/<needId>/offers/<offerId>`. The offer id is kind `offer`, and the embedded principal is the helper SEA pubkey. The helper owns the row and may withdraw it (`stated` 0) until the need is resolved on that offer.

The need owner or the subject accepts one live offer only when the graph holds the offer that helper posted and that helper still passes Check see. A caller-supplied offer that was never posted is refused. When the subject is the helper, that principal may accept their own offer. Accept sets `stated` to `0` and `accepted_offer`. Decline sets that offer to `stated` 0 and leaves the need open. Reopen is the owner only. It sets `stated` to `1`, clears `accepted_offer`, and keeps earlier offers. Accept does not elect. The admitted owner of the need stays the owner.

This page puts those four rows with a Gun signature from the writer. It does not put an unsigned stand-in. `body` and `severity` stay as posted. `spec` is an optional object id and stays as posted. A resolved need refuses withdrawal of the offer it names.

Squads coordinate assignments and SociACL access. The Reassign control uses an explicitly
provisioned assignment client and stays disabled without one. It confirms a change
only after the coordinator verifies durable prior-assignee cancellations and fresh grants. A status or assignment edit alone does not change
permissions. Existing object ownership and paths are preserved.

The workflow requires durable complete destination inventory, authority from each
destination owner, signed post/see/group cancellations, reconciliation after lost
responses, and concurrency control for assignment and grant changes. Missing rows,
stale Checks and offline edits do not establish completion. The connected runtime and isolated synthetic acceptance are described in
[durable assignment and access](assignment-runtime.md); #190 tracks production
provisioning and deployed multi-client acceptance.

Squads do not require an execution runtime in s3r.ch. A future optional router
layer may forward `pause`/`stop` command verbs to independent recipients. Delivery,
recipient acknowledgement and execution outcome would be separate states, and
none would imply an assignment or ACL change. This is outside #188/#190's scope.


Cancellation retry storage is described in [delegation cancellation recovery](delegation-cancellation.md).
## Alarm

The alarm chip is on when a tile state is `emergency`, or when the alarm soul pins an open emergency need in the same forum. Either one is enough. The pin counts only when `pinned` is `1`, `alarm.need` is that need, severity is `emergency`, and `stated` is `1`. A pin and an unpin each carry an owner-signed `rev`. A signed copy at or below the last accepted `rev` does not replace the pin. The alarm record is data, not a grant.

## This page

The board lists only ACL-admitted agents and needs from the mesh. Here, ACL-admitted
means the forum owner signed the agent's status row or a role membership at
`roles/<roleToken>/<seaPubkey>` that names the principal. Mesh rows at the souls
above install or update a tile only when a Gun signature on that row checks out
and the principal passes Check admission. Unsigned puts are ignored. An admitted
owner stays the owner when a mesh ACL edge names another pubkey. A grant does not
replace that owner. An unsigned mesh grant is not Check see on a need.

The signer of a status row is the agent pubkey, when that pubkey is already on the roster, or the forum owner. The Gun map key is the agent pubkey on the signed row. A self-signed status does not add a new pubkey. Owning the status id does not admit one either: an unsigned ACL edge can name that owner. The forum owner admits one by signing that status, or by signing a role membership at `roles/<roleToken>/<seaPubkey>`. An unsigned `null` does not remove a verified status or its alarm contribution. A removal is a signed record (`removed` is 1 and `action` is `remove`) by that agent or the forum owner, bound to that forum, that status id, and that map key.

A need row is signed by the admitted owner, or by the subject when that row accepts an offer and leaves the posted body, severity, and spec in place. A close installs only when that accepted offer is a live posted offer and the helper still passes Check see. A subject-signed close is kept when this browser already holds that need's admitted subject, or when the close carries the owner's signature of the open row and that signature names the same subject. A fresh close the owner signed is kept when those same gates pass. A payload `subject` alone is not an admission. This browser remembers the highest signed hamState and refuses an older replay after reload. An owner-signed need that arrives before ownership is loaded is kept only inside a cap, a per-forum cap, and a TTL, and it is checked again only when that need's owner appears. The alarm is signed by the admitted owner of the forum id, and a replayed unpin does not clear a newer pin. A live offer is signed by the helper and kept only when that helper passes Check see on the parent need. A live offer that arrives before that grant is loaded is kept and checked again when the grant appears. The need owner or subject may sign a cancel. A cancel (`stated` 0) is also put on `offers/<offerId>/cancel`. A later live copy at the offer key does not replace that signed cancel. A cancel that arrives before the need owner is loaded is kept and checked again when that owner appears. After a need accepts an offer, the helper cannot withdraw or remove that offer. That check uses the subscribed parent need. An unsigned need field that names another need is refused. The owner or the subject may still sign a removal. A chat line is signed by its author. The statement id names that author, so a different key cannot replace the line. A removal of that line is checked on its own. The author is read from the id, so the removal still hides the line when it arrives first. A later put of that same statement id has to be that same author. This browser drops its local copy when that verified mesh row arrives. A removal subscription is opened only after that row verifies, and only inside a cap and a TTL. A retained signed removal blocks older live copies within the bounded retention window described below. A signed need removal drops that id from the board. A signed agent removal drops that pubkey from the board. The forum owner may hide the line and may not replace its body. An unsigned row is ignored, so a public peer cannot replace agent state, task, or result by writing a row under `agents`.

An unsigned `null` does not drop a verified need or offer. A removal is a signed record (`removed` is 1, `action` is `remove`) by the admitted owner or the subject, and for an offer also by the helper, bound to that forum, that object id, and that map key.

An unsigned `null`, a malformed put, or a tag strip does not hide a signed chat line. A retraction hides that line, including a copy kept on this browser, only when the author or the forum owner signed a tombstone (`unshared` is 1) bound to that forum and that Gun key. A signature read that finishes after a later put on the same key is ignored, so a retraction is not undone by a late read of the previous line. An id inside an unsigned tombstone does not hide a different line. A local descriptive status stays on the tile only while its `lastUpdate` is strictly newer than the mesh row. A later mesh `lastUpdate` retires it, so a newer emergency shows and counts for the alarm. These display rules do not confirm a task stopped. Reply in chat closes the drawer.

Forum writes are signed with the SEA pair unlocked on this browser. A wrapped key signs after unlock. The private half stays in page memory. It is not written back to disk or onto the mesh.

Role strips, Fleet, and Command are not on this page. `/forum` is still the desktop channel.

### Squad receive ordering and local replay state

The squad board keys offers, cancellations, and removals by the subscribed parent
need and offer ID together. A cancellation authorized on one need cannot hide or
replace another need's offer with the same ID. The single-need Check calls receive
only offers for that parent.

A fresh closed need can retain a bounded, owner-authenticated parent context while
its accepted offer loads. That context permits offer verification but does not
install the closure or clear an alarm. The live-offer and Check gates still run
before the closed need becomes visible. Subject-signed need removals try the
already admitted subject key without requiring an unsigned subject hint.

Signed statuses waiting for roster admission keep the newest `lastUpdate`, with a
128-entry cap and five-minute expiry that replays do not extend. Agent removal and admission child listeners open for admitted agents or verified
self-signed statuses awaiting admission. They are capped at 128 agent keys per
board (two child listeners each) and expire after 12 quiet hours. A timer releases expired listeners even without new mesh events.
The callback generation cache is also bounded; evicted verifications cannot become
current again when a key returns.

The board saves its highest admitted status per agent in browser-local storage.
After reload it restores that state and rejects older or conflicting equal-time
statuses. Exact repeats are idempotent. This is continuity for this browser, not
proof that a first-time visitor has the latest mesh state. Clearing storage, using
a different browser, or denied storage writes removes persistence across visits;
mesh signatures alone do not establish global freshness. No SEA private keys are
stored in this replay cache.

Pending need removals retain their `need-remove` generation and a separate queue
slot from live need rows. A later live event cannot erase or change the scope of
a removal awaiting ownership. Both slots expire within five minutes.

Need-removal and parent-offer listeners require authenticated need context from
the subscribed parent need. Together with role listeners, they share a
128-listener limit and a 64-per-kind limit. Role discovery needs a child read to
obtain the signed membership: at most 16 unverified role probes may remain open,
for 30 seconds each. Untrusted token events cannot renew that window. Only an
owner-verified membership promotes a probe to the 12-hour verified window. A timer
expires listeners and calls `.off()` even when the graph is quiet.

Forum revisions reject the maximum safe integer. A subject may close only the
immediate successor of the admitted open need, with space left for an owner
reopen; a subject cannot choose an arbitrary high HAM counter, including through
a carried owner admission. Received status timestamps are bounded to 299 seconds
in the future for agents and 300 for the owner. An owner-authenticated status update may advance past
the displayed revision as well as the current clock, preserving an immediate
override at the agent's accepted boundary. This only changes displayed status. These are squad admission limits;
shape-valid signatures alone do not authorize an extreme revision.

An agent's signed removal and admission children are watched, through the bounded
listener registry, as soon as a status row naming that agent arrives, including a
pending self-signed row that is still awaiting admission. An agent enrolled only by
role membership is not watched until its status row arrives; a retained removal is
delivered when that watch opens.

A subject closure may carry a newer owner-signed open admission than this browser
remembers. Verification selects that newer matching admission, then checks the
immediate successor and live accepted offer. It still rejects a closure older
than cached state or one that changes the admitted subject.

Squad chat retains at most 256 recent deliveries in each mesh/local buffer and
renders at most 256 combined lines. Edits replace the existing ID and count as a
recent delivery. Eviction follows delivery order, so a forged future timestamp
cannot permanently occupy the window. Rows larger than 16,384 serialized string
characters are rejected. This is a bounded view of public chat, not full-history
pagination or deletion from Gun; earlier rows may remain on peers.

Chat removal listeners rotate with the 256-message delivery window and release
an evicted key's listener. Visible rows keep their listeners alive; quiet keys
outside the window expire. Authenticated chat tombstones and hidden IDs share a
512-entry, 12-hour cache. Duplicate deliveries do not extend expiry. Oldest
entries are evicted at capacity, so suppression is not permanent beyond eviction
or expiry; retained mesh removal records can reestablish it when delivered again.

Owner-signed agent status is also retained at `agents/<pub>/admission`. Later
self-signed status writes preserve this separate proof. A fresh reader verifies
the admission with the forum owner's key before installing the newest pending
self-signed status. Agent signatures cannot grant admission. Role membership
remains an alternative admission path. Previously overwritten owner signatures
cannot be recovered retroactively: the owner must republish admission when no
proof remains on the mesh. No private key is stored in the admission child.

Authenticated pending closures use an independent retry generation. Older open
rows, malformed deliveries, and conflicting equal revisions cannot discard that
context while its offer or grant loads. A newer accepted revision or valid
removal invalidates the pending retry; the existing five-minute expiry still
applies.


Offer withdrawal/removal authorization selects the freshest authenticated parent,
including an unexpired pending closure, and rechecks after signature verification.
The closure remains hidden until its offer and Check dependencies validate.

Combined chat retention uses local receipt order across both buffers. A newly
submitted local-only message can displace an older mesh row even when remote
payload timestamps are far in the future. Verified mesh copies retain precedence
for duplicate IDs.

Accepted offer buffers and the combined drawer view retain at most 32 offers per
need and 256 overall, evicting oldest deliveries. Incoming envelopes are rejected
above 16,384 serialized characters before signature verification, and retained
payloads have the same bound. This is a bounded history window, not pagination or
a guarantee that every older offer remains available for closure hydration.

### Drawer path transport

`forumArtifactSoul` now matches the SociACL #147 artifact path alongside
`forumSubtaskSoul` and `forumUpdateSoul`. The Squad writer uses the tested
`forumSoulNode` traversal: only `/` separates Gun `get` calls, so a SEA pubkey
including its literal `.` remains one segment. Empty segments and separate chat
trees are refused before traversing the graph.

These builders and transport do not authenticate ownership or authorize writes.
Mesh-backed drawer records still require admitted agent-owned object records and
the direct see plus post checks described by SociACL #147. Artifact references
do not confer access to their targets.

Check evaluation requires a nonnegative safe-integer timestamp (negative zero is
also refused), matching the consume contract. Invalid clocks deny before owner
or grant lookup, including offer preparation and helper checks at acceptance.

Offer authorship does not admit an ACL object owner. Preparing or publishing an
offer never calls `putObject` or persists ownership for the offer ID. The helper
remains the signer of the offer row, while acceptance rechecks access to the
parent need. Any independently authenticated object admission stays unchanged.

A received mesh status installs without drawer child records until authenticated
child records load. The drawer labels this as status-only data until subtasks,
updates, prompt attribution, and artifact notes verify through the mesh path. A
status signature does not authenticate child records by itself. Display labels are
a short form of the verified agent's Gun SEA public key (see `shortSea` in
`lib/forum-squad.ts`).

On reload, the unsigned status cache restores only replay high-water limits. It
does not populate the live roster or alarm state. Status rows become displayable
only after the existing mesh signature and admission path accepts them again.
An offline reload therefore shows an empty or stale roster rather than cached live rows.
The cache remains a local replay floor, not authenticated ownership or child data.

Need-cache reload follows the same boundary: saved rows restore replay limits
only, not subjects, accepted offers, or alarm data. Each need must pass signature
and admission again. Accepting one row does not promote unrelated saved rows,
and a verified row at the saved revision can be displayed without advancing the
replay floor. Offline cached needs are not shown as live records.

Forum SEA keys now require canonical base64url coordinates and a valid P-256
point, matching the SociACL principal vectors. Invalid padding-bit aliases and
off-curve points are rejected before constructing souls or comparing embedded
principals. This uses the same pinned `@noble/curves` version as the upstream
identity package, without importing SociACL at runtime. Test-vector principals in
`forum-coordination-test-vectors.ts` use deterministic valid public points and are not mounted
in product UI.

### Object-record wire boundary

`parseForumObjectRecord` validates and snapshots the `sociacl-object-v2`
record, binds its minted object ID to its owner, and returns canonical signing
bytes. Fixtures compare those bytes with the upstream implementation. The result
is explicitly unverified: a well-shaped signature string is not proof. Nothing
in this parser calls `putObject` or changes the graph. Current-key resolution,
signature verification, and revalidation on key-history changes must be wired
before these records can authorize forum or drawer access.

`verifyForumKeySignature` checks canonical compact P-256 ECDSA signatures over
SHA-256, accepting high-S and low-S as upstream does. It is a cryptographic
primitive, not a current-key resolver: even a true result must not admit an
object until key history, issuance time, and current authority are verified.
It does not accept Gun SEA envelopes or mutate the graph.

`verifyForumObjectRecord` composes parsing, issuance policy, trusted key resolution,
and signature verification. Its resolver must authenticate complete key history
and enforce rotation forks/conflicts; the module supplies no resolver and never
falls back to genesis ownership. Resolution is bound to the owner and both
evaluation times. Retired keys, missing history, and resolver failure deny.
Success applies only at that instant and does not install ACL ownership. The
production resolver and graph admission are still unwired.

`createForumObjectStore` holds only signed object records accepted through that
verifier. Ownership reads reverify rather than reuse an admission boolean.
History loss or key retirement hides ownership without deleting its issuance
floor; a newer current-key record can replace a retired record. The genesis
owner remains unchanged. The store is capped at 1024 objects and is separate
from the legacy mutable ACL. Production history resolution and UI/graph wiring
remain required; there is no unsigned `putObject` escape hatch.

`createForumKeyResolver` adapts an authenticated history provider to the object
verifier. It checks account/time binding, bounded contiguous sequences, increasing
rotation times, previous-key continuity, and key reuse. At an exact rotation time
the issuance key is the previous key. It calls the provider again for every
resolution and denies missing history rather than assuming genesis authority.
The provider must verify all rotation and recovery evidence before returning
its projection; this adapter does not authenticate raw rotation records. The
production provider is still required before live graph integration.

The [Squad admission audit](forum-admission-audit.md) maps the current receive and
publish paths to regression tests, cache bounds and remaining live acceptance.

## Business role windows

The board shows Treasurer (`treasurer`), Secretary (`secretary`), Practice Manager
(`practice-manager`) and President / PM (`president`) windows. These are role
labels, not grants. An assigned principal can open its current contributor drawer;
without verified status there is no drawer shortcut. Fixture rosters do not
populate business assignments in product UI.

The template soul carries a SEA-signed payload with exactly `forumId` and `mode`
(`distinct-principals` or `role-labels`). Both template and membership must verify
against the forum owner's current signing key. Membership is the existing
`{forumId, role, principal}` contract at `roles/<role>/<principal>`. The signature,
not the outer Gun fields or arrival order, supplies these values. Missing key
history uses the same bounded receive retry path as other forum rows. Each
signature has its own retry slot, so concurrent verification or missing keys
cannot make a later template arrival overwrite a conflicting signed mode.

Every displayed assignment still needs its retained verification receipt and
current forum ownership. Separate-principal templates prohibit a principal in
multiple roles; label templates require a single principal. Both prohibit two
principals for one role. Validation includes other admitted role tokens, not just
the four visible windows. Conflicting signed template modes or assignments hide
all assignments. There is no revision/removal contract for these records yet, so
the view cannot choose a winner or treat an unsigned deletion as a role change.
The session retains at most 128 membership pairs; exceeding that bound hides
assignments rather than overlooking a possible conflict. Reload is not proof of
complete membership history.

Allocation records, memory links/onboarding, distilled skills/scorecards, and
roadmap entries do not yet have connected authenticated sources. The windows say
so and do not substitute sample amounts, graphs or tasks. Commission, Publish
and Assign remain disabled until their own role authorization paths exist.
Resolving a need does not elect an owner or change membership.

Issue #141 remains open for those role-specific sources and their read models;
#190 retains deployed, authenticated end-to-end acceptance. This interface does
not introduce configuration variables that mount test-vector rosters in product UI.

## Permission and transition boundaries

`lib/identity/check.ts` answers permission questions. Need/offer operations live
in `lib/identity/forum-transitions.ts`: offering help, accepting or declining an
offer, withdrawal, cancellation continuation, and reopening a need. Squad calls
those operations explicitly before signing and publishing. A successful read
check alone does not close a need or accept an offer.

The transition module consumes Check results and the record validators in
`forum-check.ts`. It retains the existing owner/subject/helper restrictions,
posted-offer checks and cancellation rules. These remain local consumer logic
until SociACL #156 supplies the transition consume surface and shared vectors;
separating the module does not establish upstream conformance.


### Browser signing boundary

`SquadForum` delegates IndexedDB reads and unlocked-key observation to
`lib/identity/browser-forum-signer.ts`. A lock, replacement or disposed session
invalidates an earlier pending key read. The component receives a public-key hint
and passes a current-signer accessor to coordination adapters; it does not load
or sign with IndexedDB material directly. Publishing rechecks the current signer,
writer key and destination permission after signing, immediately before transport.
`putForumSoul` handles Gun path traversal only and grants no authority.

This extraction is part of #279. The site ACL authority source replaces the retired
squad pilot journal. Complete signed Gun history for every object remains the
admission contract; this change does not claim unfinished client migrations are done.
