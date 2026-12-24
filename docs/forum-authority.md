# Squad authority integration

`ForumAuthorityProvider` connects Squad's live read/write gates to the signed
P-384 authority graph in `lib/identity/forum-authority.ts`. The public `/feed/squad`
route mounts without a live spec until a wrapper supplies one. No production
source is configured for anonymous visitors. Source provisioning, completeness
guarantees and deployment acceptance are tracked in #190.

## Source and time boundary

A provisioned `ForumAuthoritySource` supplies independently trusted witness/SIWE/
OIDC configuration and complete snapshots. Each snapshot contains raw recovery
history and all relevant signed ownership, direct see/post, membership, object-set
and cancellation records through `completeThrough`. It must include cancellation
predecessors, even when delivery was reordered. A missing predecessor or a cycle
invalidates the snapshot. Do not infer completeness from a peer's flag or an empty
Gun response. The source must signal invalidation when completeness is lost.

Admission is bound to one exact Unix second. Refresh clears old authority before
any asynchronous work; a superseded refresh cannot install its results. Every
lookup checks the clock and evaluation instant. An expired snapshot denies even
if React has not rendered again. Production source implementations must deliver
fresh complete snapshots, rather than reuse an allow from an earlier instant.

Rows have an envelope `{ kind, soul, record }`. For grants and group records,
`soul` must be the actual subscribed canonical ACL address; membership assents
and cancellation entries name the parent row address. For object admission it is
the canonical target object ID extracted by the transport adapter. This does not
introduce a new Gun collection. Never copy the envelope address from an untrusted
record's claimed address. Signatures bind all authority-bearing fields.

The graph accepts at most 1,024 rows and 32 distinct signers per refresh. The
underlying recovery resolver has its own documented bounds. Drawer signing-key
lookup additionally resolves direct-grant accessor histories, with a total cap
of 128 principals. A missing accessor history refuses that accessor's key lookup
without creating a genesis fallback or invalidating unrelated signer evidence. Missing or conflicting
history for any evidence signer invalidates the snapshot. Malformed or forged
rows are reported and cannot contribute authority. Refresh diagnostics distinguish
bad record/address, bad proof and retired-key rejection.

## Admission and Check

Ownership requires a signed object record whose minted ID embeds its owner.
Row proofs and owner-chain resolution are delegated to vendored `sociacl-ids`
(`sociacl-ids/owner-chain`: `resolveOwnerChain`, typed grant/group row verifiers with
`claimedWriterKey`, `verifyOwnerCurrentKeyRowSignOff`, and `verifyOwnerSignOff` for
owner-rotate rows only). s3r.ch does not reimplement rotation, witness ACL, or
parallel row verifiers; every verifier result is checked via `.ok`.

The ACL statement scope must use owner-chain mode. The HTTPS adapter checks
each rotation's wire shape and account before passing a snapshot to forum
authority. The authority verifies both signatures and the chain against the
floor read from ACL. A witnessed rotation in that snapshot refuses the source.

Ownership is revalidated against authenticated owner-rotate history for every
refresh. Live grants and group rows must be signed with owner sign-off v1 bytes
under the key valid at issuance and still current now. Retired-key live grants
and rows are rejected unless an independently verified acceptance receipt
(`verifyOwnerSignOffAt`) predates the rotation, or a current-key replacement row
wins in the same complete snapshot.

After owner rotation, run the idempotent re-sign job in
`lib/identity/forum-authority-rotation-resign.ts` (see
`docs/features/forum-authority-key-rotation.md`) before treating ownership and
grants as restored. Squad publication uses `publishSquadForumAuthorityResign`.

Each forum owner's verified owner-chain floor (`minSeq`, `headSeq`, anchor `headId`)
is retained across successful refreshes in a process-wide `ForumOwnerChainFloorStore`
(`lib/identity/forum-owner-chain-floor.ts`). When `S3RCH_AUTHORITY_BACKEND=acl`,
the web process reads and advances floors through the scoped ACL statement-source
HTTPS API. ACL retains them in its protected PostgreSQL source. Gun is peer-writable
and cannot serve as the authoritative floor store. Browser contracts use an
in-memory store.

ACL confirms that the scope was initialized before the site accepts a fresh
floor, including an absent result. During a cutover, initialization imports
any floors retained by the previous store. Admission reads a fresh floor
before resolving history. A CAS conflict requires
a fresh read and validation before retry. Graph refreshes read the roster in a
batch and commit its floor changes together. A conflict rejects the refresh so
the next evaluation starts from the current floors.

In TEST, the 0.1.472 SEA exchange and session lookup call ACL's
`owner-chain-resolve` once per evaluation attempt. ACL verifies the signed
chain and reads, advances, and reads back its floor inside one protected
transaction. The exchange checks the original proof and the same evaluation
second before issuing the session.

After each successful refresh, `advance` uses SociACL `advanceOwnerChainFloor` so
the stored anchor extends only when the resolved chain contains the prior head at
the prior sequence (not a stale suffix). Edge admission passes the stored floor into
`verifyForumAuthorityRowAtEdge` and rejects rows when the caller has no rotation
history but a non-genesis floor is stored. A withheld-suffix rollback, truncated
history below the floor fails closed. Whether a floor exists is determined only by
reading the stored floor row (no separate “required” latch).

Direct grants merge deterministically by signed HAM state, then cancellation,
then canonical signing bytes. See and post are separate. Group membership requires
both member and set-owner assents, the exact destination's owner-signed object-set
binding, and acknowledgement of every applicable signed cancellation. High HAM
alone cannot erase an unobserved group cancellation. Cancellation arriving before
the join is retained when the full snapshot is evaluated.

`checkForumSee` selects the admitted owner, a live direct grant, or that object's
live same-group/named-circle path. It does not accept a caller-selected set or
walk transitive memberships. Direct and group grants require independent
cancellation. The graph's direct `checkSee` and `checkPost` never treat group
membership as direct child-write authority.

Squad offer preparation, receive-path admission and helper acceptance all use
`checkForumSee`. Acceptance rechecks the helper rather than trusting the earlier
offer. Publication checks current authority again after signing, immediately
before dispatch; revocation or a parent change during signing blocks the put.
Live acceptance does not optimistically close the need before that gate.

Chat publication no longer calls `admitFeedNode` to create ownership. A separately
signed object admission and current post authority are prerequisites. Provisioning
the live chat writer and canonical object lifecycle remains part of #190.

## Legacy migration and isolation

The Squad route no longer mounts `SeeAclProvider` or `MeshAclSync`. It does not
hydrate unsigned IndexedDB ownership/grants. The new graph has no `putObject`,
`stateSeeGrant` or legacy snapshot import method. Legacy records remain untouched
for other routes; they acquire no authority by copying their owner strings into
the new source. Migration requires fetching signed source evidence and running
normal admission. The separate `/forum` route is unchanged.

Fixture roster data is not mounted in product UI. The session deny-list for public
check-vector keys is removed; Check and signed ACL evidence remain the gates.
Status, chat and needs do not mint grants.

## Contract and tests

Runtime `sociacl-ids` is vendored from release `ids-v0.11.5` (merge `aa9fb9e`, #236).
Wire fields and signing bytes are copied/retyped from FyberLabs/SociACL commit
`b7f9bc59e800fef8420c9ced8040c925ef7ceac7`,
`typescript/ids/src/records.js` and `typescript/src/group.js`, with the forum
`checkForumSee` behavior described in its consume contract. This is the P-384
wire implementation, not an import of the Ed25519 reference graph/runtime.

The seven `forum-*` cases from `vectors/mesh/v2/group.json` are copied verbatim.
Tests evaluate them using one admission/Check instant, rather than the upstream
harness's independent Check clock. Reproduce the fixture with:

```sh
python3 scripts/fixtures/copy-forum-authority-vectors.py /path/to/SociACL
```

Additional tests cover unsigned cache exclusion, ownership collisions, path
substitution, first admission and arrival order, independent cancellation,
retired-key witnesses, expired snapshots, input mutation, superseded refreshes,
invalid times, offer/acceptance authority loss and revocation during signing.
Local and CI tests establish the consumer's admission behavior; they do not
establish live source completeness or deployed pilot acceptance.
