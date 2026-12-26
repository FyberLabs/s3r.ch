import { signatureOf } from "./forum-sign";
import { forumNameSoul } from "./identity/forum-check";

// Untrusted replay input only. The live subscription verifies the signature,
// current writer key and owner before a cached name can be displayed.
export function cachedSquadName(storage: Storage | null, forumId: string) {
  try {
    const sig = storage?.getItem(forumNameSoul(forumId));
    return sig && sig.length <= 8192 && signatureOf({ sig }) ? { sig } : null;
  } catch {
    return null;
  }
}

export function cacheSquadName(storage: Storage | null, forumId: string, sig: string) {
  try {
    storage?.setItem(forumNameSoul(forumId), sig);
  } catch {
    // The live Gun subscription still works when storage is unavailable.
  }
}
