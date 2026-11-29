import { useEffect, useState } from "react";
import { observeUnlockedForumSigner } from "@/lib/identity/browser-forum-signer";
import type { SeaPair } from "@/lib/identity/sea";

/** Same wiring as app/feed/squad/page.tsx: synchronous notify must use callback `held`. */
export function useSquadPageSigner(sessionOwner: string | null) {
  const [pair, setPair] = useState<SeaPair | null>(null);
  useEffect(() => {
    const owner = sessionOwner ?? "";
    const signer = observeUnlockedForumSigner(pub => !!owner && pub === owner, (_pub, held) => {
      setPair(held);
    });
    setPair(signer.current());
    return () => signer.stop();
  }, [sessionOwner]);
  return pair;
}