import { authoritySecond } from "./identity/authority-second";
import { p384 } from "@noble/curves/nist.js";
import { base64url } from "jose";
import { parsePrincipalId, signWithKeyring, type ObjectId, type Result } from "sociacl-ids";
import {
  OWNER_CHAIN_GENESIS_PREV_ID, ownerRotateBytes, ownerRotateId,
  signOwnerObjectRecord, verifyOwnerObjectRecord,
} from "sociacl-ids/owner-chain";
import type { SeaPair } from "./identity/sea";
import { mintSquadForumId } from "./squad-forum-mint";
import { spanFetch } from "./spanopticon";

function take<T>(result: Result<T>) {
  if (!result.ok) throw Error("Invalid Squad authority");
  return result.value;
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const now = () => Math.floor(Date.now() / 1000);

export async function prepareSquad(pair: SeaPair) {
  const principal = take(parsePrincipalId(pair.pub));
  const forum = mintSquadForumId(principal) as ObjectId;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(principal)));
  const scope = "squad_" + Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") + "_" + forum.slice(-32);
  return withSquadKey(pair, forum, (previous, next, nextKey) => {
    const issuedAt = now();
    const body = { v: 1, kind: "owner-rotate", principal, seq: 1, prevKey: principal,
      nextKey, prevId: OWNER_CHAIN_GENESIS_PREV_ID, issuedAt } as const;
    const bytes = ownerRotateBytes(body);
    const rotation = { ...body, prevSig: take(signWithKeyring(previous, bytes, principal)),
      nextSig: take(signWithKeyring(next, bytes, nextKey)) };
    const ownership = take(signOwnerObjectRecord({ object: forum, owner: principal, issuedAt }, next, nextKey));
    return { scope, forum, principal, rotation, ownership };
  });
}

export async function withSquadKey<T>(pair: SeaPair, forum: string,
  use: (previous: Uint8Array, next: Uint8Array, key: import("sociacl-ids").PrincipalId) => T) {
  const previous = new Uint8Array(base64url.decode(pair.priv));
  let next: Uint8Array | undefined;
  try {
    // Reproducible from the unlocked owner and public forum, without storing a second secret.
    const root = await crypto.subtle.importKey("raw", previous, "HKDF", false, ["deriveBits"]);
    next = new Uint8Array(await crypto.subtle.deriveBits({
      name: "HKDF", hash: "SHA-384", salt: utf8(forum), info: utf8("s3rch-squad-owner-v1"),
    }, root, 384));
    const point = p384.getPublicKey(next, false);
    const nextKey = take(parsePrincipalId(base64url.encode(point.slice(1, 49)) + "." + base64url.encode(point.slice(49))));
    return use(previous, next, nextKey);
  } finally {
    previous.fill(0);
    next?.fill(0);
  }
}

type Squad = Awaited<ReturnType<typeof prepareSquad>>;

async function post(scope: string, operation: string, body: object) {
  const response = await spanFetch("/statements/" + scope + "/" + operation, {
    method: "POST", signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (response.status !== 200) throw Error("Squad request refused");
  return response.json();
}

export async function createSquad(pair: SeaPair) {
  const squad = await prepareSquad(pair);
  const { scope, forum, rotation, ownership } = squad;
  const result = await post(scope, "create", { evaluatedAt: await authoritySecond(), forum, rows: [
    { kind: "owner-rotate", soul: ownerRotateId(rotation), record: rotation },
    { kind: "object", soul: forum, record: ownership },
  ] });
  if (result.ok !== true) throw Error("Squad creation refused");
  return squad;
}

type Readback = { fence: string; snapshot: { completeThrough: number;
  history: { accounts: { principal: string; rotations: Squad["rotation"][] }[] };
  rows: { kind: string; soul: string; record: Squad["ownership"] }[] } };

export function verifiedOwner(squad: Squad, at: number, { fence, snapshot }: Readback, completed = now()) {
  const accounts = snapshot.history.accounts.filter(a => a.principal === squad.principal);
  const objects = snapshot.rows.filter(r => r.kind === "object" && r.soul === squad.forum);
  if (completed < at || completed - at > 2 || !/^[0-9a-f]{64}$/.test(fence) || snapshot.completeThrough !== at ||
      accounts.length !== 1 || objects.length !== 1 || accounts[0].rotations.length !== 1 ||
      ownerRotateId(accounts[0].rotations[0]) !== ownerRotateId(squad.rotation) ||
      objects[0].record.sig !== squad.ownership.sig || objects[0].record.object !== squad.forum ||
      objects[0].record.owner !== squad.principal) throw Error("Squad owner mismatch");
  take(verifyOwnerObjectRecord(objects[0].record, accounts[0].rotations, { now: at }));
  return squad.principal;
}

export async function readSquadOwner(squad: Squad) {
  const evaluatedAt = await authoritySecond();
  return verifiedOwner(squad, evaluatedAt, await post(squad.scope, "snapshot", { evaluatedAt }));
}
