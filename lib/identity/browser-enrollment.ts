import { base64url } from "jose";
import { createSeaPair, isSeaPair, type SeaPair } from "./sea";

type Challenge = { account: string; challenge: string; principal: string | null };

async function localPair({account, principal}: Challenge): Promise<SeaPair> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("s3rch-oidc-keys", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pairs");
    open.onerror = () => reject(Error("Browser key storage unavailable"));
    open.onsuccess = () => resolve(open.result);
  });
  try {
    // Generate outside the transaction. Concurrent tabs serialize their read and add.
    const candidate = principal === null ? await createSeaPair() : null;
    return await new Promise<SeaPair>((resolve, reject) => {
      const tx = db.transaction("pairs", "readwrite");
      const store = tx.objectStore("pairs");
      const read = store.get(account);
      let pair: SeaPair | undefined;
      read.onsuccess = () => {
        if (read.result === undefined && candidate) {
          store.add(candidate, account);
          pair = candidate;
        } else if (isSeaPair(read.result)) pair = read.result;
      };
      tx.onabort = () => reject(Error("Browser key storage failed"));
      tx.oncomplete = () => pair ? resolve(pair) : reject(Error("Original device required"));
    });
  } finally { db.close(); }
}

export async function prove(input: Challenge, pair: SeaPair) {
  if (input.principal !== null && input.principal !== pair.pub) throw Error("Original device required");
  const [x,y] = pair.pub.split(".");
  const key = await crypto.subtle.importKey("jwk",
    { kty: "EC", crv: "P-384", x, y, d: pair.priv }, { name: "ECDSA", namedCurve: "P-384" }, false, ["sign"]);
  const message = ["s3rch-sea-v1", input.account, input.challenge, pair.pub].join("\n");
  const signature = await crypto.subtle.sign({name: "ECDSA", hash: "SHA-384"}, key, new TextEncoder().encode(message));
  return { challenge: input.challenge, principal: pair.pub, signature: base64url.encode(new Uint8Array(signature)) };
}

export async function enroll(token: string, current: () => boolean) {
  const base = new URL(process.env.NEXT_PUBLIC_SEA_AUTH_ORIGIN ?? "");
  if (base.protocol !== "https:" || base.href !== base.origin + "/" || base.origin === location.origin) {
    throw Error("Invalid enrollment origin");
  }
  async function post(operation: string, body: object) {
    if (!current()) throw Error("Login ended");
    const response = await fetch(base.origin + "/auth/sea/" + operation, {
      method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error("Enrollment unavailable");
    return response.json();
  }
  const start: Challenge = await post("challenge", {});
  if (typeof start.account !== "string" || !/^[a-f0-9]{64}$/.test(start.account) ||
      typeof start.challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(start.challenge) ||
      !(start.principal === null || typeof start.principal === "string") || !current()) {
    throw Error("Invalid enrollment challenge");
  }
  const pair = await localPair(start);
  const result = await post("complete", await prove(start, pair));
  if (result.principal !== pair.pub || result.currentKey !== pair.pub) throw Error("Enrollment mismatch");
  return { pair, account: start.account };
}
