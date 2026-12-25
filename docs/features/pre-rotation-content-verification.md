# Pre-rotation principal content verification

Signed forum content (room chat, squad statements, bot tasks, drawer display rows, and related surfaces) binds authorship to a **principal**, not only to whichever SEA key is current at read time.

## Current-key path

When the signing key at `issuedAt` is still the principal's current key, verifiers use the existing `writerKey(principal, issuedAt, now)` fast path. No acceptance receipt is required.

## Historical path (after rotation)

When the owner chain has rotated past the key that signed the content, verifiers refuse `writerKey` and require:

1. An **owner sign-off binding** (`OSF1:`) over the canonical pre-signature record bytes (`s3rch-forum-record-v1` purpose for ES384 forum envelopes; drawer rows use `s3rch-forum-child-v1`).
2. An **acceptance receipt** from a configured observer (`S3RCH_FORUM_ACCEPTANCE_POLICY` / forum acceptance policy). The receipt's `acceptedAt` must be at or after the content's `issuedAt` and must precede any rotation that retired the signing key.

`ForumAuthorityGraph.verifyAsPrincipal` performs the SociACL `verifyOwnerSignOffAt` check. `resolvePrincipalContentSigningKey` is the shared helper used by room chat, bot channels, plane updates, and related paths.

Self-claimed `issuedAt` alone never establishes a historical signing key. Acceptance without a matching owner binding is ignored.

## Receive proofs

`createForumReceiveProofs` remains **current-key** for enrollment and queue priority. Historical rows may display when admission receipts are present even if receive proofs no longer treat the principal as enrolled under a rotated key.

## Related issues

- Tracking: [#756](https://github.com/FyberLabs/s3r.ch/issues/756)
- Owner grants after rotation: [#757](https://github.com/FyberLabs/s3r.ch/issues/757)
- SociACL receipt API: [FyberLabs/SociACL#238](https://github.com/FyberLabs/SociACL/issues/238) (closed in `sociacl-ids` 0.12.x via `verifyOwnerSignOffAt`)

Report forwards and withdrawals carry only a signer and signature. They require the current key because the source report timestamp cannot date a forward. Native bot replies use the current reader identity while message admission checks the original signed payload. The receive queue bounds the binding and copies only the three bounded receipt fields.
