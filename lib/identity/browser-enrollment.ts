import { lengthPrefixed, parseOidcCredential, parsePrincipalId, signWithKeyring } from "sociacl-ids";
import { base64url } from "jose";
import { createSeaPair, isSeaPair, type SeaPair } from "./sea";

type HistoryContext = { iss: string; sub: string; tenant: string; issuedAt: number };
type Challenge = { history?: HistoryContext; account: string; challenge: string; principal: string | null };

async function localPair({account, principal}: Pick<Challenge, 'account' | 'principal'>): Promise<SeaPair | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("s3rch-oidc-keys", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pairs");
    open.onerror = () => reject(Error("Browser key storage unavailable"));
    open.onsuccess = () => resolve(open.result);
  });
  try {
    // Generate outside the transaction. Concurrent tabs serialize their read and add.
    const candidate = principal === null ? await createSeaPair() : null;
    return await new Promise<SeaPair | undefined>((resolve, reject) => {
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
      tx.oncomplete = () => resolve(pair);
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

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

export async function historyProof(start: Challenge, pair: SeaPair, issuer: string, subject: string) {
  if (!start.history) return {};
  const { iss, sub, tenant, issuedAt } = start.history;
  const principal = parsePrincipalId(pair.pub);
  if (!principal.ok || !parseOidcCredential({ iss, sub, tenant }).ok || iss !== issuer || sub !== subject ||
      tenant !== process.env.NEXT_PUBLIC_MEDIA_TENANT_ID || !Number.isSafeInteger(issuedAt) ||
      await sha256Hex(JSON.stringify(["s3rch-sea-v1", tenant, iss, "s3rch-web", sub])) !== start.account) {
    throw Error("Wrong enrollment identity");
  }
  const nonce = await sha256Hex(start.challenge);
  const secret = base64url.decode(pair.priv);
  const sign = (fields: string[]) => {
    const bytes = lengthPrefixed(fields);
    if (!bytes.ok) throw Error("Invalid history");
    const signature = signWithKeyring(secret, bytes.value, principal.value);
    if (!signature.ok) throw Error("Invalid history proof");
    return signature.value;
  };
  try {
    return { history: { issuedAt, epub: pair.epub,
      genesisSig: sign(["sociacl-genesis-epub-v1", pair.pub, pair.epub, String(issuedAt)]),
      linkSig: sign(["sociacl-link-oidc-v1", pair.pub, iss, tenant, sub, String(issuedAt), nonce]),
    } };
  } finally { secret.fill(0); }
}

export async function enroll(token: string, current: () => boolean, issuer: string, subject: string) {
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
  if (!pair) throw Error("Original device required");
  const result = await post("complete", { ...await prove(start, pair), ...await historyProof(start, pair, issuer, subject) });
  if (result.principal !== pair.pub || result.currentKey !== pair.pub) throw Error("Enrollment mismatch");
  return { pair, account: start.account };
}

/** A valid signed currentKey can unlock only the matching existing browser record. */
export async function restoreKey(issuer: string, subject: string, key: string) {
  const tenant = process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
  if (!tenant || !subject || !globalThis.indexedDB) return;
  const scope = JSON.stringify(["s3rch-sea-v1", tenant.toLowerCase(), issuer, "s3rch-web", subject]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope));
  const account = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  // A verified session can continue without an unlocked signing key.
  const pair = await localPair({account, principal: key}).catch(() => undefined);
  if (pair?.pub === key) return {account, pair};
}
