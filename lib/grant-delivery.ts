/**
 * Live mesh delivery of granted Gun objects.
 *
 * A see-grant on the dest ACL is not login, not share-into-mesh, and not
 * a public put. Delivery is a holder-initiated put onto
 * `s3rch/granted/<accessor>/{items|rooms|users}/<encodeKey(id)>`.
 * The accessor `.map().on` that inbox after SIWE. Public / Network /
 * Discover never read this path. URL fetches stay handoffs.
 *
 * A verified tombstone replaces the latest inbox grant. First delivery
 * / privilege-up can wait on the mesh. Unshare tombstones on
 * `s3rch/items|rooms|users` stay there — this path must not resurrect
 * those public rows.
 *
 * Writes `v: 1`. Unknown `v` fails closed. No SIWE / SEA secrets.
 */

import { authenticateGrantNode, expectedGrantPrincipal, grantClaimName, scopedGrantClaim, signGrantNode, type GrantProofGraph } from "./grant-delivery-proof";
import { readGrantKey } from "./grant-key-client";
import { createMemorySeeAcl, ownerSeeGraph, updateSeeAclSlot, type InboxGrantHead, type MemorySeeAcl } from "./identity/see-acl";
import { readSingleUnlockedIdentity, readUnlockedMeshRevision } from "./identity/unlocked-mesh";
import { legacyUserSoul } from "./identity/legacy-user-soul";
import { isSeaPubkey } from "./identity/forum-check";
import { isNativePost } from "./compose";
import {
  GUN_PROTOCOL_V,
  protocolVersionOf,
  toGunNode,
  fromGunNode,
  type FeedItem,
  type GunFeedNode,
  type GunUserNode,
  type IdentitySeeGrant,
} from "./feed-types";
import {
  checkSee,
  encodeKey,
  grantLiveAt,
  isMetaId,
  isUrlLeafId,
  itemSoul,
  roomSoul,
  sameAccessor,
  S3RCH_GRANTED,
  S3RCH_ITEMS,
  S3RCH_ROOMS,
  S3RCH_ROOT,
  S3RCH_USERS,
  userObjectId,
  type AccessorId,
  type CheckObjectId,
  type SeeAcl,
  type SeeGraph,
} from "./identity/check";
import {
  fromGunRoomNode,
  toGunRoomNode,
  type GunRoomNode,
  type Room,
} from "./rooms";
import {
  composeUser,
  fromGunUserNode,
  isUserIdentityClaimId,
  toGunUserNode,
  userNodeHasForbiddenSecrets,
  type User,
} from "./users";

export { S3RCH_GRANTED };

export type GrantInboxKind = "items" | "rooms" | "users";

/**
 * Grant-delivery inbox. Not share-into-mesh.
 * gun.get('s3rch').get('granted').get(accessor).get(kind).get(encodeKey(id))
 */
export function grantedSoul(
  accessor: AccessorId,
  kind: GrantInboxKind,
  objectId: string,
): string {
  if (!isSeaPubkey(accessor)) throw new Error("SEA principal required");
  return `${S3RCH_ROOT}/${S3RCH_GRANTED}/${accessor}/${kind}/${encodeKey(objectId)}`;
}

export const GRANT_DELIVERED_COPY =
  "Granted. It can take a moment to arrive.";

export const GRANT_DELIVERY_WAIT_COPY =
  "Granted. Waiting for a live connection.";

export const GRANT_REVOKED_COPY =
  "Revoked.";

export const GRANT_REVOKE_PENDING_COPY =
  "Reconnect your saved identity and retry the revocation.";

export type GrantDeliveryKind = "item" | "room" | "user";

export type GunGrantDeliveryNode = {
  retracted?: 0;
  kind: GrantDeliveryKind;
  objectId: string;
  owner: string;
  accessor: string;
  from: number;
  until: number;
  payload: string;
  ts: number;
  /** Missing reads as v1. Unknown future versions fail closed. */
  v?: number;
};

export type GunGrantTombstone = {
  retracted: 1;
  kind: GrantDeliveryKind;
  objectId: string;
  owner: string;
  accessor: string;
  ts: number;
  v?: number;
};

export type GrantPutTarget = {
  accessorKey: string;
  kindKey: GrantInboxKind;
  objectKey: string;
  soul: string;
  node: GunGrantDeliveryNode | GunGrantTombstone;
};

export type PrepareGrantResult =
  | GrantPutTarget
  | { denied: true; reason: string };

export type AcceptedGrantDelivery =
  | { kind: "item"; item: FeedItem; grant: IdentitySeeGrant; owner: string }
  | { kind: "room"; room: Room; grant: IdentitySeeGrant; owner: string }
  | { kind: "user"; user: User; grant: IdentitySeeGrant; owner: string };

export type AcceptGrantResult =
  | AcceptedGrantDelivery
  | { retracted: true; objectId: string; owner: string; kind: GrantDeliveryKind }
  | { denied: true; reason: string };

const FORBIDDEN_SECRET_KEYS = [
  "priv",
  "epriv",
  "signature",
  "siwe",
  "seaPair",
  "wrap",
  "paper",
  "dek",
  "kek",
  "walletSignature",
] as const;

export function grantKindKey(kind: GrantDeliveryKind): GrantInboxKind {
  if (kind === "item") return "items";
  if (kind === "room") return "rooms";
  return "users";
}

export function grantDeliveryKindFromKey(
  key: string,
): GrantDeliveryKind | undefined {
  if (key === "items" || key === "item") return "item";
  if (key === "rooms" || key === "room") return "room";
  if (key === "users" || key === "user") return "user";
  return undefined;
}

export function checksumAccessor(accessor: string): string | null {
  return isSeaPubkey(accessor) ? accessor : null;
}

/** Public graph souls. Delivery must not write these. */
export function isPublicGraphSoul(soul: string): boolean {
  const trimmed = soul.trim();
  if (trimmed.startsWith(`${S3RCH_ROOT}/${S3RCH_GRANTED}/`)) return false;
  return (
    trimmed.startsWith(`${S3RCH_ROOT}/${S3RCH_ITEMS}/`) ||
    trimmed.startsWith(`${S3RCH_ROOT}/${S3RCH_ROOMS}/`) ||
    trimmed.startsWith(`${S3RCH_ROOT}/${S3RCH_USERS}/`)
  );
}

export function isGrantDeliverableItem(
  item: Pick<FeedItem, "source" | "kind" | "id">,
): boolean {
  if (!item.id.trim() || isUrlLeafId(item.id) || isMetaId(item.id)) return false;
  return isNativePost(item);
}

function nodeHasForbiddenSecrets(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return FORBIDDEN_SECRET_KEYS.some((key) => key in record);
}

function encodePayload(value: object): string | null {
  if (nodeHasForbiddenSecrets(value)) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

function decodePayload(raw: string): Record<string, unknown> | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    if (nodeHasForbiddenSecrets(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function resolveDeliveryObject(
  acl: SeeGraph,
  kind: GrantDeliveryKind,
  objectId: string,
): CheckObjectId | undefined {
  const claimId = objectId.trim();
  if (!claimId || isUrlLeafId(claimId) || isMetaId(claimId)) return undefined;
  if (acl.hasObject(claimId, 0)) return claimId;
  if (kind === "item") {
    const item = itemSoul(claimId);
    if (acl.hasObject(item, 0)) return item;
    return undefined;
  }
  if (kind === "room") {
    const room = roomSoul(claimId);
    if (acl.hasObject(room, 0)) return room;
    return undefined;
  }
  const user = userObjectId(claimId);
  if (user && acl.hasObject(user, 0)) return user;
  if (acl.hasObject(claimId, 0)) return claimId;
  return undefined;
}

function deliveryGrant(
  objectId: string,
  accessor: string,
  from: number,
  until: number,
): IdentitySeeGrant {
  return { claimId: objectId, accessor, from, until };
}

function putTarget(
  kind: GrantDeliveryKind,
  objectId: string,
  accessor: string,
  node: GunGrantDeliveryNode | GunGrantTombstone,
): GrantPutTarget | { denied: true; reason: string } {
  const accessorKey = checksumAccessor(accessor);
  if (!accessorKey) return { denied: true, reason: "bad-accessor" };
  const kindKey = grantKindKey(kind);
  const objectKey = encodeKey(objectId);
  const soul = grantedSoul(accessorKey, kindKey, objectId);
  if (isPublicGraphSoul(soul) || isUrlLeafId(soul) || isMetaId(soul)) {
    return { denied: true, reason: "public-path" };
  }
  return { accessorKey, kindKey, objectKey, soul, node };
}

function requireLiveGrant(
  acl: SeeAcl,
  owner: AccessorId,
  accessor: AccessorId,
  kind: GrantDeliveryKind,
  objectId: string,
  now: number,
): CheckObjectId | undefined {
  const dest = checksumAccessor(owner);
  const who = checksumAccessor(accessor);
  if (!dest || !who || sameAccessor(dest, who)) return undefined;
  const ownerGraph = ownerSeeGraph(acl);
  const object = resolveDeliveryObject(ownerGraph, kind, objectId);
  if (!object) return undefined;
  if (!sameAccessor(ownerGraph.ownerOf(object, now), dest)) return undefined;
  const result = checkSee(ownerGraph, object, who, now);
  if (!result.allowed) return undefined;
  return object;
}

function composeDeliveryNode(input: {
  kind: GrantDeliveryKind;
  objectId: string;
  owner: string;
  accessor: string;
  from: number;
  until: number;
  payload: string;
  ts: number;
}): GunGrantDeliveryNode | null {
  const owner = checksumAccessor(input.owner);
  const accessor = checksumAccessor(input.accessor);
  if (!owner || !accessor) return null;
  if (input.from >= input.until) return null;
  if (!input.objectId.trim() || !input.payload) return null;
  return {
    kind: input.kind,
    objectId: input.objectId.trim(),
    owner,
    accessor,
    from: input.from,
    until: input.until,
    payload: input.payload,
    ts: input.ts,
    v: GUN_PROTOCOL_V,
  };
}

/**
 * Holder: dest Check must already allow see at now, then put the
 * admitted native post onto the accessor's granted inbox.
 */
export function prepareGrantItemDelivery(
  acl: SeeAcl,
  item: FeedItem,
  owner: string,
  grant: IdentitySeeGrant,
  now: number,
): PrepareGrantResult {
  if (!isGrantDeliverableItem(item)) {
    return { denied: true, reason: "not-deliverable" };
  }
  const accessor = checksumAccessor(grant.accessor);
  const dest = checksumAccessor(owner);
  if (!accessor || !dest) return { denied: true, reason: "bad-accessor" };
  if (!grantLiveAt(grant, now)) return { denied: true, reason: "grant-window" };
  const object = requireLiveGrant(acl, dest, accessor, "item", item.id, now);
  if (!object) return { denied: true, reason: "check" };
  const payload = encodePayload(toGunNode(item));
  if (!payload) return { denied: true, reason: "payload" };
  const node = composeDeliveryNode({
    kind: "item",
    objectId: item.id,
    owner: dest,
    accessor,
    from: grant.from,
    until: grant.until,
    payload,
    ts: now,
  });
  if (!node) return { denied: true, reason: "node" };
  return putTarget("item", item.id, accessor, node);
}

/**
 * Holder: dest Check must already allow see at now, then put the
 * admitted room node onto the accessor's granted inbox.
 * Does not deliver posts, chat, or presence inside the room.
 */
export function prepareGrantRoomDelivery(
  acl: SeeAcl,
  room: Room,
  owner: string,
  grant: IdentitySeeGrant,
  now: number,
): PrepareGrantResult {
  const accessor = checksumAccessor(grant.accessor);
  const dest = checksumAccessor(owner);
  if (!accessor || !dest) return { denied: true, reason: "bad-accessor" };
  if (!grantLiveAt(grant, now)) return { denied: true, reason: "grant-window" };
  const object = requireLiveGrant(acl, dest, accessor, "room", room.id, now);
  if (!object) return { denied: true, reason: "check" };
  const payload = encodePayload(toGunRoomNode(room));
  if (!payload) return { denied: true, reason: "payload" };
  const node = composeDeliveryNode({
    kind: "room",
    objectId: room.id,
    owner: dest,
    accessor,
    from: grant.from,
    until: grant.until,
    payload,
    ts: now,
  });
  if (!node) return { denied: true, reason: "node" };
  return putTarget("room", room.id, accessor, node);
}

/**
 * Holder: dest Check must already allow see at now, then put a user
 * node that carries only the granted claim (wallet claim → empty
 * indicators). Does not dump the private footprint.
 */
export function prepareGrantUserDelivery(
  acl: SeeAcl,
  user: User,
  owner: string,
  grant: IdentitySeeGrant,
  now: number,
): PrepareGrantResult {
  const accessor = checksumAccessor(grant.accessor);
  const dest = checksumAccessor(owner);
  if (!accessor || !dest) return { denied: true, reason: "bad-accessor" };
  if (!grantLiveAt(grant, now)) return { denied: true, reason: "grant-window" };
  if (!sameAccessor(user.id, dest)) return { denied: true, reason: "owner" };

  const claimId = grant.claimId.trim();
  if (!claimId || isUrlLeafId(claimId) || isMetaId(claimId)) {
    return { denied: true, reason: "not-deliverable" };
  }

  const object = requireLiveGrant(acl, dest, accessor, "user", claimId, now);
  if (!object) return { denied: true, reason: "check" };

  const walletClaim = isUserIdentityClaimId(claimId, user.id);
  const held = user.indicators.some(
    (row) => row.toLowerCase() === claimId.toLowerCase(),
  );
  if (!walletClaim && !held) return { denied: true, reason: "not-held" };

  const published = composeUser({
    address: user.id,
    indicators: walletClaim ? [] : [claimId],
    nowSeconds: now,
  });
  if (!published) return { denied: true, reason: "user" };
  const payload = encodePayload(toGunUserNode(published));
  if (!payload) return { denied: true, reason: "payload" };
  const node = composeDeliveryNode({
    kind: "user",
    objectId: scopedGrantClaim(dest, claimId),
    owner: dest,
    accessor,
    from: grant.from,
    until: grant.until,
    payload,
    ts: now,
  });
  if (!node) return { denied: true, reason: "node" };
  return putTarget("user", node.objectId, accessor, node);
}

/** Privilege-down on the mesh: tombstone the grant-inbox row. */
export function prepareGrantRetract(
  owner: string,
  grant: IdentitySeeGrant,
  kind: GrantDeliveryKind,
  objectId: string,
  now: number,
): PrepareGrantResult {
  const accessor = checksumAccessor(grant.accessor);
  const dest = checksumAccessor(owner);
  if (!accessor || !dest) return { denied: true, reason: "bad-accessor" };
  const claim = objectId.trim() || grant.claimId.trim();
  const id = kind === "user" && claim ? scopedGrantClaim(dest, claim) : claim;
  if (!id) return { denied: true, reason: "object" };
  const node: GunGrantTombstone = {
    retracted: 1,
    kind,
    objectId: id,
    owner: dest,
    accessor,
    ts: now,
    v: GUN_PROTOCOL_V,
  };
  return putTarget(kind, id, accessor, node);
}

export function isGrantTombstone(
  value: unknown,
): value is GunGrantTombstone {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (nodeHasForbiddenSecrets(record)) return false;
  if (protocolVersionOf(record.v) === null) return false;
  if (record.retracted !== 1) return false;
  const kind = grantDeliveryKindFromKey(String(record.kind ?? ""));
  return (
    kind !== undefined &&
    typeof record.objectId === "string" &&
    record.objectId.trim().length > 0 &&
    typeof record.owner === "string" &&
    typeof record.accessor === "string" &&
    typeof record.ts === "number" &&
    Number.isFinite(record.ts)
  );
}

export function fromGrantDeliveryNode(
  value: unknown,
): GunGrantDeliveryNode | null {
  if (!value || typeof value !== "object") return null;
  if (isGrantTombstone(value)) return null;
  const record = value as Record<string, unknown>;
  if (nodeHasForbiddenSecrets(record)) return null;
  if (protocolVersionOf(record.v) === null) return null;
  const kind = grantDeliveryKindFromKey(String(record.kind ?? ""));
  if (!kind) return null;
  if (typeof record.objectId !== "string" || !record.objectId.trim()) return null;
  if (typeof record.owner !== "string" || !record.owner.trim()) return null;
  if (typeof record.accessor !== "string" || !record.accessor.trim()) return null;
  if (typeof record.payload !== "string" || !record.payload.trim()) return null;
  if (typeof record.from !== "number" || !Number.isFinite(record.from)) return null;
  if (typeof record.until !== "number" || !Number.isFinite(record.until)) {
    return null;
  }
  if (record.from >= record.until) return null;
  const owner = checksumAccessor(record.owner);
  const accessor = checksumAccessor(record.accessor);
  if (!owner || !accessor) return null;
  return {
    kind,
    objectId: record.objectId.trim(),
    owner,
    accessor,
    from: record.from,
    until: record.until,
    payload: record.payload,
    ts: typeof record.ts === "number" && Number.isFinite(record.ts) ? record.ts : 0,
    v: GUN_PROTOCOL_V,
  };
}

function decodeItemPayload(payload: string): FeedItem | null {
  const parsed = decodePayload(payload);
  if (!parsed) return null;
  const item = fromGunNode(parsed as Partial<GunFeedNode>);
  if (!item || !isGrantDeliverableItem(item)) return null;
  return item;
}

function decodeRoomPayload(payload: string): Room | null {
  const parsed = decodePayload(payload);
  if (!parsed) return null;
  return fromGunRoomNode(parsed as Partial<GunRoomNode>);
}

function decodeUserPayload(payload: string): User | null {
  const parsed = decodePayload(payload);
  if (!parsed) return null;
  if (userNodeHasForbiddenSecrets(parsed)) return null;
  return fromGunUserNode(parsed as Partial<GunUserNode> & Record<string, unknown>);
}

type GrantTransport = { kind: GrantInboxKind; key: string; graph: GrantProofGraph };

function verifyDelivery(value: unknown, accessor: AccessorId, now: number, transport?: GrantTransport):
  { head: InboxGrantHead; result: AcceptGrantResult } | { denied: true; reason: string } {
  const who = checksumAccessor(accessor);
  if (!who) return { denied: true, reason: "bad-accessor" };
  const row = isGrantTombstone(value) ? value : fromGrantDeliveryNode(value);
  const proof = value && typeof value === "object" && "ownerProof" in value ? value.ownerProof : null;
  if (!row || !transport || transport.kind !== grantKindKey(row.kind) || transport.key !== encodeKey(row.objectId) ||
      typeof proof !== "string" || !authenticateGrantNode(row, proof, transport.graph, now)) return { denied: true, reason: "owner-proof" };
  if (!sameAccessor(row.accessor, who)) return { denied: true, reason: "accessor" };
  const { owner, kind, objectId, ts } = row;
  const head: InboxGrantHead = { owner, accessor: who, kind, objectId, ts, proof, retracted: row.retracted === 1 };
  const claim = kind === "user" ? grantClaimName(objectId, owner) : objectId;
  if (!claim) return { denied: true, reason: "object" };
  if (row.retracted === 1) return { head, result: { retracted: true, objectId: claim, owner, kind } };

  const grant = deliveryGrant(objectId, who, row.from, row.until);
  if (!grantLiveAt(grant, now)) return { denied: true, reason: now < grant.from ? "future-from" : "expired" };
  head.grant = grant;
  if (kind === "item") {
    const item = decodeItemPayload(row.payload);
    if (!item || item.id !== objectId || item.author !== owner) return { denied: true, reason: "payload" };
    head.objects = [itemSoul(objectId), objectId];
    return { head, result: { kind, item, grant, owner } };
  }
  if (kind === "room") {
    const room = decodeRoomPayload(row.payload);
    if (!room || room.id !== objectId || room.owner !== owner) return { denied: true, reason: "payload" };
    head.objects = [roomSoul(objectId), objectId];
    return { head, result: { kind, room, grant, owner } };
  }
  const user = decodeUserPayload(row.payload);
  if (!user || user.id !== owner ||
      (claim === owner ? user.indicators.length !== 0 : user.indicators.length !== 1 || user.indicators[0] !== claim)) {
    return { denied: true, reason: "payload" };
  }
  head.objects = [legacyUserSoul(owner), owner, objectId];
  return { head, result: { kind, user, grant, owner } };
}

function projectDelivery(acl: MemorySeeAcl, delivery: { head: InboxGrantHead; result: AcceptGrantResult }, now: number): AcceptGrantResult {
  const { head, result } = delivery;
  if (head.retracted) return result;
  const object = head.kind === "user" ? head.objectId : head.objects?.[0];
  return object && checkSee(acl, object, head.accessor, now).allowed ? result : { denied: true, reason: "check" };
}

/** Apply a verified delivery once. Equal tombstones supersede equal grants. */
export function acceptGrantDelivery(acl: MemorySeeAcl, value: unknown, accessor: AccessorId, now: number,
  transport?: GrantTransport): AcceptGrantResult {
  const delivery = verifyDelivery(value, accessor, now, transport);
  if ("denied" in delivery) return delivery;
  return acl.advanceInbox(delivery.head) === "applied" ? projectDelivery(acl, delivery, now) : { denied: true, reason: "replay" };
}

/** Compare and commit in IndexedDB before projecting data into the receiving UI. */
export async function acceptPersistedGrantDelivery(acl: MemorySeeAcl, value: unknown, accessor: AccessorId, now: number,
  transport: GrantTransport, signal?: AbortSignal, factory = globalThis.indexedDB): Promise<AcceptGrantResult> {
  const delivery = verifyDelivery(value, accessor, now, transport);
  if ("denied" in delivery) return delivery;
  try {
    const { decision, inbox } = await updateSeeAclSlot(factory, snapshot => {
      signal?.throwIfAborted();
      const current = createMemorySeeAcl(snapshot);
      const decision = current.advanceInbox(delivery.head);
      const write = decision === "applied" ? current.snapshot() : undefined;
      return { write, result: { decision, inbox: write?.inbox ?? snapshot.inbox } };
    });
    signal?.throwIfAborted();
    if (inbox) acl.mergeInbox(inbox);
    // Reconstruct the view from the exact current signed row without applying it again.
    return decision === "stale" ? { denied: true, reason: "replay" } : projectDelivery(acl, delivery, now);
  } catch {
    return { denied: true, reason: "storage" };
  }
}

export type GrantGunRef = {
  get: (key: string) => GrantGunRef;
  put: (data: unknown) => GrantGunRef;
  map?: () => {
    on: (cb: (data: unknown, key: string) => void) => { off?: () => void };
  };
};

function keyForDelivery(owner: string, issuedAt: number, key: string): GrantProofGraph {
  return { writerKey: (principal, at) => principal === owner && at === issuedAt ? key : null };
}

const MAX_ACTIVE_GRANT_PROOFS = 32;
const MAX_PENDING_GRANT_PROOFS = 256;

function waitForGrantKeyRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

async function retryInboxGrantKey(owner: string, issuedAt: number, signal: AbortSignal, fetcher?: typeof fetch): Promise<string | null> {
  let delay = 500;
  while (!signal.aborted) {
    const result = await readGrantKey(owner, issuedAt, signal, fetcher);
    if (result.status === "ready") return result.key;
    if (result.status === "denied") break;
    await waitForGrantKeyRetry(delay, signal);
    delay = Math.min(delay * 2, 30_000);
  }
  return null;
}

type QueuedGrantProof = { address: string; retracted: boolean; run: () => Promise<void>; cancel: () => void };

/** Bound work from the public inbox and preserve delivery order per address. */
export function createGrantInboxReader(signal: AbortSignal, fetcher?: typeof fetch) {
  const waiting: QueuedGrantProof[] = [];
  const active = new Set<string>();
  const scheduled = new Set<string>();
  const keyReads = new Map<string, ReturnType<typeof retryInboxGrantKey>>();
  signal.addEventListener("abort", () => {
    for (const work of waiting.splice(0)) work.cancel();
  }, { once: true });

  function readOwnerKey(owner: string, issuedAt: number) {
    const address = `${owner}/${issuedAt}`;
    const existing = keyReads.get(address);
    if (existing) return existing;
    const read = retryInboxGrantKey(owner, issuedAt, signal, fetcher).finally(() => keyReads.delete(address));
    keyReads.set(address, read);
    return read;
  }

  function drain() {
    while (!signal.aborted && active.size < MAX_ACTIVE_GRANT_PROOFS) {
      const index = waiting.findIndex(work => !active.has(work.address));
      if (index < 0) return;
      const [work] = waiting.splice(index, 1);
      active.add(work.address);
      void work.run().finally(() => {
        active.delete(work.address);
        drain();
      });
    }
  }

  return (value: unknown, accessor: string, kind: GrantInboxKind, key: string) => {
    const parsed = isGrantTombstone(value) ? value : fromGrantDeliveryNode(value);
    const signature = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "ownerProof")?.value : null;
    if (signal.aborted || !parsed || typeof signature !== "string" || !/^[A-Za-z0-9_-]{128}$/.test(signature) ||
        (!parsed.retracted && parsed.payload.length > 128 * 1024) || !sameAccessor(parsed.accessor, accessor) ||
        kind !== grantKindKey(parsed.kind) || key !== encodeKey(parsed.objectId)) return Promise.resolve(null);
    const owner = expectedGrantPrincipal(parsed.kind, parsed.objectId);
    const address = `${kind}/${key}`, proof = `${address}/${signature}`;
    if (!owner || owner !== parsed.owner || scheduled.has(proof)) return Promise.resolve(null);
    const retracted = parsed.retracted === 1;
    if (scheduled.size >= MAX_PENDING_GRANT_PROOFS) {
      // Preserve capacity for revocations during a burst of grant deliveries.
      const replace = retracted ? waiting.findLastIndex(work => !work.retracted) : -1;
      if (replace < 0) return Promise.resolve(null);
      waiting.splice(replace, 1)[0].cancel();
    }
    const node = retracted
      ? { retracted: 1 as const, kind: parsed.kind, objectId: parsed.objectId, owner, accessor: parsed.accessor, ts: parsed.ts, ownerProof: signature, v: parsed.v }
      : { ...parsed, ownerProof: signature };
    return new Promise<{ node: typeof node; transport: { kind: GrantInboxKind; key: string; graph: GrantProofGraph } } | null>(resolve => {
      scheduled.add(proof);
      waiting.push({
        address,
        retracted,
        cancel() { scheduled.delete(proof); resolve(null); },
        async run() {
          const currentKey = await readOwnerKey(owner, node.ts);
          scheduled.delete(proof);
          resolve(currentKey && !signal.aborted ? { node, transport: { kind, key, graph: keyForDelivery(owner, node.ts, currentKey) } } : null);
        },
      });
      drain();
    });
  };
}

/** Resolve the owner key again before sending an authenticated inbox row. */
export async function putGrantDelivery(gun: GrantGunRef, target: GrantPutTarget): Promise<boolean> {
  const selected = readSingleUnlockedIdentity();
  const owner = expectedGrantPrincipal(target.node.kind, target.node.objectId);
  if (!selected || !owner || owner !== target.node.owner) return false;
  const result = await readGrantKey(owner, target.node.ts);
  if (result.status !== "ready" || readUnlockedMeshRevision() !== selected.revision || result.key !== selected.pair.pub) return false;
  const graph = keyForDelivery(owner, target.node.ts, result.key);
  const ownerProof = signGrantNode(target.node, selected.pair, graph, Math.floor(Date.now() / 1000));
  if (!ownerProof) return false;
  try {
    gun.get(S3RCH_ROOT).get(S3RCH_GRANTED).get(target.accessorKey).get(target.kindKey).get(target.objectKey)
      .put({ ...target.node, retracted: target.node.retracted ?? 0, ownerProof });
    return true;
  } catch {
    return false;
  }
}

export function grantInboxRef(
  gun: GrantGunRef,
  accessor: string,
  kind: GrantInboxKind,
): GrantGunRef | null {
  const accessorKey = checksumAccessor(accessor);
  if (!accessorKey) return null;
  return gun.get(S3RCH_ROOT).get(S3RCH_GRANTED).get(accessorKey).get(kind);
}
