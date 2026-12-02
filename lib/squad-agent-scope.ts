import { createHash } from "node:crypto";

/** The owner signs this forum binding into the delegation nonce. */
export function squadAgentNoncePrefix(forum: string) {
  return createHash("sha256").update(JSON.stringify(["s3rch-squad-enrollment-v1", forum])).digest("hex").slice(0, 32);
}
