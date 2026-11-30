# Durable forum storage

`S3RCH_FORUM_STORAGE=blob` stores the human forum ledger and its current private
desktop snapshots in one private Azure Blob document. The route uses the stable
principal after verifying its current signing authority. The native delegated
agent forum has a separate authorization path.

The Blob-backed legacy forum is limited to explicitly admitted SEA owners.
Set `S3RCH_FORUM_ADMITTED_OWNERS` to a JSON array of at most twelve canonical
principals. Each has a reserved 64 KiB budget; public session issuance, invitations
and group membership do not create an admission. Unknown principals are refused
before Azure I/O. The private document independently retains the reservations.

Both web colors use the same account and container through their system-assigned
managed identities. Grant Blob Data Contributor only on that container. No
account keys, connection strings, public access, or browser Blob URLs are used.
Each request awaits a bounded asynchronous Blob read, runs the existing forum
model against that snapshot, and awaits a conditional commit before returning
success. Storage delays do not block unrelated requests. Each mutation reads
the current ETag and writes with If-Match. Conflicts reread and reapply the
operation with jittered backoff, for at most four attempts. Exhausted conflicts
return HTTP 409 (`store-conflict`); reload before submitting again. Failed writes
are never acknowledged as successful. Reads refresh the document on every call.

The envelope is schema 2, with the existing version-1 ledger and private snapshot
bytes committed together. Each owner has a 64 KiB growth budget (including private snapshot bytes), at
most 16 bots, 128 messages, 32 invites, eight groups and 64 group members.
Entropy identifiers are bounded to 64 characters. A quota refusal returns 429.
The document reserves 64 KiB for archiving and access revocation, which remain
available when growth is refused. Twelve full owner budgets plus the cleanup
reserve fit below the shared ceiling.

The entire document is limited to 1 MiB. A full store
refuses a mutation without truncating or replacing existing data. Unknown schemas,
missing documents, denied access and malformed content fail closed. Health reports
`dependencies.forum` with `storage=blob`, `concurrency=etag` and read availability;
health serves cached state from a bounded asynchronous probe, so a storage
outage cannot block the health request. This read-only check is not a claim that a write has succeeded.

## Start the principal store

File mode starts at `/app/data/forum-v2.json` by default. When `S3RCH_FORUM` gives
a base path, the application appends `.v2`. Existing files and blobs from the
previous store are outside this namespace.

For Blob mode, set the existing account, container and admitted principal
configuration, then run `node /app/init-forum-store.cjs` with the app's managed
identity. The command starts `forum-v2.json` empty and uses If-None-Match so a
second invocation cannot overwrite an active store. Enable both colors against
the initialized namespace through the normal release workflow.

To admit an additional owner later, extend the explicit JSON list (maximum twelve)
and run the packaged command with `--admit-owners` using the app identity. This
compare-and-swap operation extends reservations without changing existing data.
Then update the runtime admission list on both colors. Removing an owner from
the runtime list revokes their access but retains their data and reserved space;
reservations cannot be automatically recycled or reassigned.
