import {
  isForumSignature, readForumSignature as verify, signForumRecord as sign,
} from "sociacl-ids/forum-signatures";
import type { SeaPair } from "@/lib/identity/sea";

export async function signForumRecord(record: unknown, pair: SeaPair): Promise<string | null> {
  return sign(record, pair);
}

export async function readForumSignature(sig: unknown, pub: string): Promise<unknown> {
  return verify(sig, pub);
}

export function signatureOf(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const sig = (data as { sig?: unknown }).sig;
  return isForumSignature(sig) ? sig : null;
}
