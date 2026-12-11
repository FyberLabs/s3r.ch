/**
 * Lab dest ACL for light Check see-grants.
 *
 * In-memory graph with optional IndexedDB persistence. Grants are
 * `IdentitySeeGrant` records only. Do not write SIWE signatures, SEA
 * priv / epriv, wrap envelopes, or paper strings here — and never onto
 * public Gun.
 */

import type { IdentitySeeGrant } from "@/lib/feed-types";
import {
  grantNamesObject,
  sameAccessor,
  type AccessorId,
  type CheckObjectId,
  type SeeAcl,
  type SeeGraph,
} from "./check";

export const SEE_ACL_IDB_NAME = "s3rch-see-acl";
export const SEE_ACL_IDB_VERSION = 1;
export const SEE_ACL_STORE_NAME = "dest";
// The legacy slot mixes local state and unverified peer rows. Retain it on
// disk but do not allow its grants or ownership claims to seed authority.
export const SEE_ACL_RECORD_KEY = "local-v2";

export type InboxGrantHead = {
  owner: string; accessor: string; kind: "item" | "room" | "user"; objectId: string;
  ts: number; proof: string; retracted: boolean;
  grant?: IdentitySeeGrant; objects?: CheckObjectId[];
};

const inboxKey = ({ owner, accessor, kind, objectId }: InboxGrantHead) => JSON.stringify([owner, accessor, kind, objectId]);
const supersedes = (head: InboxGrantHead, current: InboxGrantHead) => head.ts > current.ts ||
  (head.ts === current.ts && head.retracted && !current.retracted);

export type SeeAclSnapshot = {
  objects: Array<{ object: CheckObjectId; owner: AccessorId }>;
  grants: IdentitySeeGrant[];
  inbox?: InboxGrantHead[];
};

export type MemorySeeAcl = SeeAcl & {
  readonly ownerGraph: SeeGraph;
  snapshot(): SeeAclSnapshot;
  replace(snapshot: SeeAclSnapshot): void;
  advanceInbox(head: InboxGrantHead): "applied" | "same" | "stale";
  mergeInbox(heads: readonly InboxGrantHead[]): void;
  /** Fires after the graph changes so a reader can run Check again. */
  subscribe(listener: () => void): () => void;
};

const FORBIDDEN_SECRET_KEYS = [
  "priv",
  "epriv",
  "seaPair",
  "wrap",
  "paper",
  "signature",
  "walletSignature",
  "siwe",
  "dek",
  "kek",
] as const;

export function isIdentitySeeGrant(value: unknown): value is IdentitySeeGrant {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  for (const key of FORBIDDEN_SECRET_KEYS) {
    if (key in record) return false;
  }
  return (
    typeof record.claimId === "string" &&
    record.claimId.length > 0 &&
    typeof record.accessor === "string" &&
    record.accessor.length > 0 &&
    typeof record.from === "number" &&
    Number.isFinite(record.from) &&
    typeof record.until === "number" &&
    Number.isFinite(record.until)
  );
}

function sanitizeInbox(value: unknown): InboxGrantHead[] {
  if (!Array.isArray(value)) return [];
  const heads = new Map<string, InboxGrantHead>();
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const { owner, accessor, kind, objectId, ts, proof, retracted, grant, objects } = row;
    if (![owner, accessor, objectId].every(s => typeof s === "string" && s.length > 0) ||
        !["item", "room", "user"].includes(kind) || !Number.isSafeInteger(ts) || ts < 0 ||
        typeof proof !== "string" || !/^[A-Za-z0-9_-]{128}$/.test(proof) || typeof retracted !== "boolean") continue;
    const head: InboxGrantHead = { owner, accessor, kind, objectId, ts, proof, retracted };
    if (!retracted) {
      if (!isIdentitySeeGrant(grant) || grant.claimId !== objectId || grant.accessor !== accessor ||
          !Array.isArray(objects) || objects.length < 1 || objects.length > 3 ||
          !objects.every(o => typeof o === "string" && o.length > 0)) continue;
      const { claimId, from, until } = grant;
      head.grant = { claimId, accessor, from, until };
      head.objects = [...objects];
    }
    const key = inboxKey(head), current = heads.get(key);
    if (!current || supersedes(head, current)) heads.set(key, head);
  }
  return [...heads.values()];
}

export function emptySeeAclSnapshot(): SeeAclSnapshot {
  return { objects: [], grants: [] };
}

export function sanitizeSeeAclSnapshot(value: unknown): SeeAclSnapshot {
  if (!value || typeof value !== "object") return emptySeeAclSnapshot();
  const record = value as Record<string, unknown>;
  for (const key of FORBIDDEN_SECRET_KEYS) {
    if (key in record) return emptySeeAclSnapshot();
  }
  const objects: SeeAclSnapshot["objects"] = [];
  if (Array.isArray(record.objects)) {
    for (const row of record.objects) {
      if (!row || typeof row !== "object") continue;
      const item = row as Record<string, unknown>;
      if (typeof item.object !== "string" || typeof item.owner !== "string") continue;
      if (!item.object || !item.owner) continue;
      objects.push({ object: item.object, owner: item.owner });
    }
  }
  const grants: IdentitySeeGrant[] = [];
  if (Array.isArray(record.grants)) {
    for (const grant of record.grants) {
      if (isIdentitySeeGrant(grant)) {
        grants.push({
          claimId: grant.claimId,
          accessor: grant.accessor,
          from: grant.from,
          until: grant.until,
        });
      }
    }
  }
  const inbox = sanitizeInbox(record.inbox);
  return inbox.length ? { objects, grants, inbox } : { objects, grants };
}

function matchesGrantObject(grant: IdentitySeeGrant, object: CheckObjectId): boolean {
  return grantNamesObject(grant, object);
}

export function createMemorySeeAcl(seed: SeeAclSnapshot = emptySeeAclSnapshot()): MemorySeeAcl {
  const objects = new Map<CheckObjectId, AccessorId>();
  const grants: IdentitySeeGrant[] = [];
  const inbox = new Map<string, InboxGrantHead>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  function ownerOf(object: CheckObjectId) {
    return objects.get(object) ?? [...inbox.values()].find(head => head.objects?.includes(object))?.owner;
  }
  const ownerGraph: SeeGraph = Object.freeze({
    hasObject: (object: CheckObjectId) => objects.has(object),
    ownerOf: (object: CheckObjectId) => objects.get(object),
    seeGrants: (object: CheckObjectId) => grants.filter(grant => matchesGrantObject(grant, object)),
  });
  const acl: MemorySeeAcl = {
    ownerGraph,
    hasObject: object => ownerOf(object) !== undefined,
    ownerOf,
    seeGrants(object, _now: number) {
      const heads = [...inbox.values()];
      const owner = ownerOf(object);
      const local = grants.filter(grant => matchesGrantObject(grant, object) && !heads.some(head =>
        head.owner === owner && head.accessor === grant.accessor && matchesGrantObject(grant, head.objectId)));
      const received = heads.flatMap(head => head.grant && matchesGrantObject(head.grant, object) ? [head.grant] : []);
      return [...local, ...received];
    },
    advanceInbox(head) {
      const key = inboxKey(head), current = inbox.get(key);
      if (current && !supersedes(head, current)) {
        return head.ts === current.ts && head.proof === current.proof ? "same" : "stale";
      }
      inbox.set(key, head);
      notify();
      return "applied";
    },
    mergeInbox(heads) {
      for (const head of heads) acl.advanceInbox(head);
    },
    putObject(object, owner) {
      if (objects.get(object) === owner) return;
      objects.set(object, owner);
      notify();
    },
    stateSeeGrant(_owner, grant) {
      if (!isIdentitySeeGrant(grant)) return;
      const next: IdentitySeeGrant = {
        claimId: grant.claimId,
        accessor: grant.accessor,
        from: grant.from,
        until: grant.until,
      };
      const index = grants.findIndex(
        (existing) =>
          existing.claimId === next.claimId &&
          sameAccessor(existing.accessor, next.accessor) &&
          existing.from === next.from &&
          existing.until === next.until,
      );
      if (index >= 0) return;
      grants.push(next);
      notify();
    },
    unstateSeeGrant(_owner, accessor, object) {
      let removed = false;
      for (let i = grants.length - 1; i >= 0; i -= 1) {
        const grant = grants[i];
        if (!grant) continue;
        if (matchesGrantObject(grant, object) && sameAccessor(grant.accessor, accessor)) {
          grants.splice(i, 1);
          removed = true;
        }
      }
      if (removed) notify();
    },
    snapshot() {
      return {
        objects: [...objects.entries()].map(([object, owner]) => ({ object, owner })),
        grants: grants.map((grant) => ({
          claimId: grant.claimId,
          accessor: grant.accessor,
          from: grant.from,
          until: grant.until,
        })),
        ...(inbox.size ? { inbox: sanitizeInbox([...inbox.values()]) } : {}),
      };
    },
    replace(snapshot) {
      objects.clear();
      grants.length = 0;
      inbox.clear();
      const clean = sanitizeSeeAclSnapshot(snapshot);
      for (const row of clean.objects) {
        objects.set(row.object, row.owner);
      }
      grants.push(...clean.grants);
      for (const head of clean.inbox ?? []) inbox.set(inboxKey(head), head);
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  acl.replace(sanitizeSeeAclSnapshot(seed));
  return acl;
}

function requireFactory(factory: IDBFactory | undefined): IDBFactory {
  if (!factory) {
    throw new Error("IndexedDB is not available in this runtime.");
  }
  return factory;
}

function openSeeAclDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(SEE_ACL_IDB_NAME, SEE_ACL_IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SEE_ACL_STORE_NAME)) {
        db.createObjectStore(SEE_ACL_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB open failed."));
  });
}

function idbRequest<T>(
  factory: IDBFactory | undefined,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const dbFactory = requireFactory(factory);
  return openSeeAclDb(dbFactory).then((db) => {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(SEE_ACL_STORE_NAME, mode);
      const request = run(tx.objectStore(SEE_ACL_STORE_NAME));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error("IndexedDB request failed."));
      tx.oncomplete = () => db.close();
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error("IndexedDB transaction aborted."));
      };
    });
  });
}

export async function readSeeAclSnapshot(
  factory: IDBFactory | undefined = globalThis.indexedDB,
): Promise<SeeAclSnapshot> {
  try {
    const raw = await idbRequest(factory, "readonly", (store) =>
      store.get(SEE_ACL_RECORD_KEY),
    );
    return sanitizeSeeAclSnapshot(raw);
  } catch {
    return emptySeeAclSnapshot();
  }
}

export async function writeSeeAclSnapshot(
  snapshot: SeeAclSnapshot,
  factory: IDBFactory | undefined = globalThis.indexedDB,
): Promise<void> {
  const incoming = sanitizeSeeAclSnapshot(snapshot);
  await updateSeeAclSlot(factory, stored => {
    incoming.inbox = sanitizeInbox([...(stored.inbox ?? []), ...(incoming.inbox ?? [])]);
    return { write: sanitizeSeeAclSnapshot(incoming), result: undefined };
  });
}

/** Serialize incoming grant decisions across tabs and return only after commit. */
export async function updateSeeAclSlot<T>(factory: IDBFactory | undefined,
  update: (snapshot: SeeAclSnapshot) => { write?: SeeAclSnapshot; result: T }): Promise<T> {
  const db = await openSeeAclDb(requireFactory(factory));
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(SEE_ACL_STORE_NAME, "readwrite"), store = tx.objectStore(SEE_ACL_STORE_NAME);
    const request = store.get(SEE_ACL_RECORD_KEY);
    let result: T;
    request.onsuccess = () => {
      try {
        const change = update(sanitizeSeeAclSnapshot(request.result));
        result = change.result;
        if (change.write) store.put(change.write, SEE_ACL_RECORD_KEY);
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error("IndexedDB transaction aborted.")); };
  });
}

export async function hydrateSeeAcl(
  acl: MemorySeeAcl,
  factory: IDBFactory | undefined = globalThis.indexedDB,
): Promise<MemorySeeAcl> {
  const snapshot = await readSeeAclSnapshot(factory);
  acl.replace(snapshot);
  return acl;
}

export async function persistSeeAcl(
  acl: MemorySeeAcl,
  factory: IDBFactory | undefined = globalThis.indexedDB,
): Promise<void> {
  await writeSeeAclSnapshot(acl.snapshot(), factory);
}

/** Outgoing edits and publication only consult grants stated on this device. */
export function ownerSeeGraph(acl: SeeAcl): SeeGraph {
  return "ownerGraph" in acl ? (acl as MemorySeeAcl).ownerGraph : acl;
}

export function grantsOwnedBy(
  acl: SeeAcl,
  owner: AccessorId,
): IdentitySeeGrant[] {
  const objects: CheckObjectId[] = [];
  if ("snapshot" in acl && typeof (acl as MemorySeeAcl).snapshot === "function") {
    for (const row of (acl as MemorySeeAcl).snapshot().objects) {
      if (sameAccessor(row.owner, owner)) objects.push(row.object);
    }
  }
  const graph = ownerSeeGraph(acl);
  const seen = new Set<string>();
  const out: IdentitySeeGrant[] = [];
  for (const object of objects) {
    for (const grant of graph.seeGrants(object, 0)) {
      const key = `${grant.claimId}|${grant.accessor}|${grant.from}|${grant.until}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(grant);
    }
  }
  return out;
}
