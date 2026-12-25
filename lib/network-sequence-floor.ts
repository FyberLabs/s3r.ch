// Only pass IDs from a verified, linked history. Never feed raw Gun messages
// into the floor: an unauthenticated conflict could otherwise freeze a network.
export function isNetworkId(value: unknown): value is string {
  return typeof value === "string" && /^net:[0-9a-f]{64}$/.test(value);
}

export type VerifiedHead = Readonly<{
  networkId: string;
  seq: number;
  recordId: string;
}>;

export type FloorDecision = "current" | "stale" | "frozen" | "gap";

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open("s3rch-network-history", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("heads");
      request.result.createObjectStore("records");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

/** Replay verified records from genesis. Compare and commit in one cross-tab transaction. */
export async function observeVerifiedHead(
  { networkId, seq, recordId }: VerifiedHead,
  factory: IDBFactory = indexedDB,
): Promise<FloorDecision> {
  if (!isNetworkId(networkId) || !Number.isSafeInteger(seq) ||
      seq < 0 || !/^[0-9a-f]{64}$/.test(recordId)) throw Error("Invalid network history key");
  const db = await open(factory);
  try {
    return await new Promise<FloorDecision>((resolve, reject) => {
      const tx = db.transaction(["heads", "records"], "readwrite");
      const heads = tx.objectStore("heads");
      const records = tx.objectStore("records");
      const key = [networkId, seq];
      const last = heads.get(networkId);
      const prior = records.get(key);
      let decision: FloorDecision = "frozen";
      tx.onabort = () => reject(tx.error ?? Error("History update aborted"));
      tx.oncomplete = () => resolve(decision);
      // IndexedDB completes requests in submission order.
      prior.onsuccess = () => {
        const head = last.result;
        if (head === "frozen") return;
        if (head !== undefined && (!Number.isSafeInteger(head) || head < 0)) {
          tx.abort();
          return;
        }
        if (seq <= (head ?? -1)) {
          if (prior.result !== recordId) {
            // Commit the freeze before returning, including forks behind the tip.
            heads.put("frozen", networkId);
          } else {
            decision = seq === head ? "current" : "stale";
          }
        } else if (seq !== (head ?? -1) + 1) {
          decision = "gap";
        } else {
          records.add(recordId, key);
          heads.put(seq, networkId);
          decision = "current";
        }
      };
    });
  } finally {
    db.close();
  }
}
