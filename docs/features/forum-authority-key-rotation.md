# Forum authority after SEA key rotation

## Problem

Forum ownership, direct see/post grants, group memberships, object-set bindings, and
their cancellations are owner sign-off rows verified under the **current** signing
key. SociACL returns `retired-key` when a row still carries an earlier key’s
signature. After a routine owner rotation, those rows stop admitting until they are
replaced or independently witnessed.

Receipt-backed admission (`verifyOwnerSignOffAt` with configured observer keys)
preserves rows that were accepted before rotation. Deployments without that policy
depend on an explicit re-sign path.

## Re-sign job

`lib/identity/forum-authority-rotation-resign.ts` plans idempotent re-sign intents:

- Detect rows signed by a retired key that still matter, lack a current-key
  replacement in the same complete snapshot, and are not already superseded by a
  current-key revocation or other winning row at `at`.
- Re-sign with the owner’s **current** key at evaluation time `at`.
- For each grant or group slot, bump `hamState` monotonically (preserving historical
  grant → revoke → re-grant order); bump `issuedAt` for object ownership rows.
- Re-sign cancellations together with their grants so revoked access cannot return.

`appendForumAuthorityRotationResign` signs and appends only rows not already present
(canonical bytes identity). `forumAuthorityRotationResignComplete` is true when no
further replacements are required.

Squad forums publish through `publishSquadForumAuthorityResign`
(`lib/squad-forum-authority-resign.ts`), which checks the graph after planning and
after append. Protected reads and statement admission use `roomAuthorityReadDiagnosticsBlock` with the
refreshed graph so benign `retired-key` grant history beside current-key replacements is
allowed (object rows remain historical-only). Squad re-sign verification uses
`forumAuthorityResignDiagnosticsBlock`.

## Rotation workflow

1. Publish the wallet-witnessed rotation, protect the new keyring locally and sign in with the new key.
2. On sites with the ACL backend enabled, making the pending backup current first calls the authenticated squad rotation endpoint. The browser plans replacements from the owner's rows and rotation chain and presents the full batch for owner approval. Cancelling leaves the backup pending without signing any rows. Only approved signatures return to the server. The server independently rebuilds the batch and checks the current session, signatures, quotas and candidate graph.
3. The server appends up to 65 rows and 65,536 bytes per fenced write and checks the snapshot between writes. Group cancellations precede grants, with successor keys and winning HAM states first. Ownership comes last. A conflict or incomplete read leaves the pending backup available for retry. Re-selecting the same file resumes from current ACL state.

Bulk chat, statements, drawers, and other content anchoring is tracked separately
(#758). This job scope is forum ACL owner rows and their cancellations only.

## Receipt alternative

When `ForumAuthorityConfig.acceptance` lists observer keys, rows may carry acceptance
receipts. `ForumAuthorityGraph.verifyAsPrincipal` and authority refresh already call
`verifyOwnerSignOffAt` for those rows. That path does not remove the need for re-sign
on meshes without receipts.