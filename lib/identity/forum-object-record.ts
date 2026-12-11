/** Wire-boundary parse only. Signature verification is forum authority admission. */
import { parseObjectRecord } from "sociacl-ids";

export type UnverifiedObjectRecord = Readonly<{
  object: string;
  owner: string;
  issuedAt: number;
  sig: string;
}>;

/** Snapshot one object-owner row via SociACL `parseObjectRecord` (0.12.0). */
export function parseForumObjectRecord(input: unknown): Readonly<{
  record: UnverifiedObjectRecord;
  bytes: Uint8Array;
}> | null {
  const parsed = parseObjectRecord(input);
  if (!parsed.ok) return null;
  const { record, bytes } = parsed.value;
  return Object.freeze({
    record: Object.freeze({
      object: record.object,
      owner: record.owner,
      issuedAt: record.issuedAt,
      sig: record.sig,
    }),
    bytes,
  });
}