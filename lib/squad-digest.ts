import { sha256 } from "viem";

/** Artifact wire digests use lowercase hex without a 0x prefix. */
export function squadDigest(value: string | Uint8Array) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return sha256(bytes).slice(2);
}
