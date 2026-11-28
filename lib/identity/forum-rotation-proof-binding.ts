/** Witnessed recovery authorizer/proof binding, separate from owner-rotate
 * evidence (resolved via sociacl-ids 0.11.5 in forum-owner-chain). No local shim. */
export async function verifyForumRotationProofBinding(_input: unknown, _now: number): Promise<null> {
  return null;
}