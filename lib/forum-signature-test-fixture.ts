const prefix = "SociACL.forum.v1.ES384." + "A".repeat(128) + ".";

// Tests that inject a verifier still exercise the real envelope router.
export function mockForumSignature(row: unknown, key: string): string {
  return prefix + JSON.stringify([row, key]);
}

export async function readMockForumSignature(signature: string, key: string): Promise<unknown> {
  const [row, signer] = JSON.parse(signature.slice(prefix.length));
  return signer === key ? row : null;
}
