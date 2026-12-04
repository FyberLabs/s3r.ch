import { createHash } from "node:crypto";
import { RecordConflict, type RecordStore } from "./record-store";
import { isSeaPubkey } from "./identity/forum-check";
import type { VisorRosterMember } from "./visor-companion-squad";

type VisorCompanionBinding = Readonly<{ session: string; generation: string; principal: string }>;

export type VisorCompanionSetSnapshot = Readonly<{
  setId: string;
  setGeneration: string;
  companions: ReadonlyMap<string, VisorCompanionBinding>;
  roster?: readonly VisorRosterMember[];
  retired: ReadonlyMap<string, readonly VisorCompanionBinding[]>;
  retiredSetIds: readonly string[];
  retiredSetGenerations: readonly string[];
}>;

export type VisorCompanionSetEntry = Readonly<{
  snapshot: VisorCompanionSetSnapshot | null;
  revision: string | null;
}>;

export type VisorCompanionSetStore = Readonly<{
  read(tenant: string, owner: string, machineId: string): Promise<VisorCompanionSetEntry>;
  write(tenant: string, owner: string, machineId: string, snapshot: VisorCompanionSetSnapshot, expectedRevision: string | null): Promise<void>;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_ACTIVE_COMPANIONS = 8;
export const MAX_VISOR_TENANT_RECORDS = 256;
export const MAX_VISOR_OWNER_RECORDS = 16;
const MAX_RETIRED_COMPANIONS = 8;
export const MAX_RETIRED_SET_COORDINATES = 64;
const sortedFieldNames = (row: Record<string, unknown>) => Object.keys(row).sort((a, b) => a.localeCompare(b));

function retiredBindingCount(retired: ReadonlyMap<string, readonly VisorCompanionBinding[]>) {
  let count = 0;
  for (const rows of retired.values()) count += rows.length;
  return count;
}

function decodeRoster(rows: unknown, companions: ReadonlyMap<string, VisorCompanionBinding>): readonly VisorRosterMember[] {
  if (!Array.isArray(rows) || rows.length > MAX_ACTIVE_COMPANIONS) throw new Error("Invalid Visor roster");
  const companionPrincipals = new Set([...companions.values()].map(row => row.principal));
  const seen = new Set<string>();
  return rows.map(row => {
    if (!row || sortedFieldNames(row).join() !== "principal,role" ||
        (row.role !== "companion" && row.role !== "external") ||
        typeof row.principal !== "string" || !isSeaPubkey(row.principal) || seen.has(row.principal) ||
        (row.role === "companion") !== companionPrincipals.has(row.principal)) throw new Error("Invalid Visor roster");
    seen.add(row.principal);
    return Object.freeze({ principal: row.principal, role: row.role });
  });
}

function encode(snapshot: VisorCompanionSetSnapshot, forum: string): Uint8Array {
  const rowList = (map: ReadonlyMap<string, VisorCompanionBinding>) =>
    [...map.entries()].map(([companion, row]) =>
      Object.freeze({ companion, session: row.session, generation: row.generation, principal: row.principal }))
      .sort((a, b) => a.companion.localeCompare(b.companion) || a.generation.localeCompare(b.generation));
  const retired = [...snapshot.retired.entries()].flatMap(([companion, rows]) =>
    rows.map(row => Object.freeze({ companion, session: row.session, generation: row.generation, principal: row.principal })))
    .sort((a, b) => a.companion.localeCompare(b.companion) || a.generation.localeCompare(b.generation));
  if (snapshot.companions.size > MAX_ACTIVE_COMPANIONS || retiredBindingCount(snapshot.retired) > MAX_RETIRED_COMPANIONS) {
    throw new Error("Visor companion set capacity");
  }
  const text = JSON.stringify({
    version: 3, setId: snapshot.setId, setGeneration: snapshot.setGeneration,
    forum, companions: rowList(snapshot.companions), retired,
    roster: decodeRoster(snapshot.roster ?? [], snapshot.companions),
    retiredSetIds: decodeCoordinates(snapshot.retiredSetIds, snapshot.setId),
    retiredSetGenerations: decodeCoordinates(snapshot.retiredSetGenerations, snapshot.setGeneration),
  });
  if (new TextEncoder().encode(text).byteLength > 16384) throw new Error("Visor companion set capacity");
  return new TextEncoder().encode(text);
}

function decodeBindings(rows: unknown, out: Map<string, VisorCompanionBinding>, maxRows: number) {
  if (!Array.isArray(rows) || rows.length > maxRows) throw new Error("Invalid visor companion set");
  for (const row of rows) {
    if (!row || sortedFieldNames(row as Record<string, unknown>).join() !== "companion,generation,principal,session" ||
        !uuid.test(row.companion) || !uuid.test(row.session) || !uuid.test(row.generation) ||
        typeof row.principal !== "string" || out.has(row.companion)) throw new Error("Invalid visor companion set");
    out.set(row.companion, Object.freeze({ session: row.session, generation: row.generation, principal: row.principal }));
  }
}

function decodeRetired(rows: unknown, out: Map<string, VisorCompanionBinding[]>, maxRows: number) {
  if (!Array.isArray(rows) || rows.length > maxRows) throw new Error("Invalid visor companion set");
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || sortedFieldNames(row as Record<string, unknown>).join() !== "companion,generation,principal,session" ||
        !uuid.test(row.companion) || !uuid.test(row.session) || !uuid.test(row.generation) ||
        typeof row.principal !== "string") throw new Error("Invalid visor companion set");
    const key = `${row.companion}:${row.generation}`;
    if (seen.has(key)) throw new Error("Invalid visor companion set");
    seen.add(key);
    const binding = Object.freeze({ session: row.session, generation: row.generation, principal: row.principal });
    const list = out.get(row.companion) ?? [];
    list.push(binding);
    out.set(row.companion, list);
  }
}

function decodeCoordinates(value: unknown, active: string): readonly string[] {
  if (!Array.isArray(value) || value.length > MAX_RETIRED_SET_COORDINATES ||
    value.some(id => typeof id !== "string" || !uuid.test(id) || id === active) ||
    new Set(value).size !== value.length) throw new Error("Invalid retired visor companion coordinates");
  return Object.freeze([...value]);
}

function decode(bytes: Uint8Array): VisorCompanionSetSnapshot & { forum?: string } {
  if (bytes.byteLength > 16384) throw new Error("Invalid visor companion set");
  const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!value || ![1, 2, 3].includes(value.version) || !uuid.test(value.setId) || !uuid.test(value.setGeneration)) {
    throw new Error("Invalid visor companion set");
  }
  const companions = new Map<string, VisorCompanionBinding>();
  decodeBindings(value.companions, companions, MAX_ACTIVE_COMPANIONS);
  const retired = new Map<string, VisorCompanionBinding[]>();
  if (value.version >= 2) decodeRetired(value.retired ?? [], retired, MAX_RETIRED_COMPANIONS);
  const retiredSetIds = value.version === 3 ? decodeCoordinates(value.retiredSetIds, value.setId) : [];
  const retiredSetGenerations = value.version === 3 ? decodeCoordinates(value.retiredSetGenerations, value.setGeneration) : [];
  // Older readers ignore these optional version 3 fields and keep using the fence.
  const { forum } = value;
  if (forum !== undefined && (typeof forum !== "string" || !/^[a-f0-9]{64}$/.test(forum))) {
    throw new Error("Invalid Visor roster forum");
  }
  const roster = value.roster === undefined ? [] : decodeRoster(value.roster, companions);
  return Object.freeze({ setId: value.setId, setGeneration: value.setGeneration, forum, companions, roster, retired,
    retiredSetIds, retiredSetGenerations });
}

function recordName(forumId: string, tenant: string, owner: string, machineId: string) {
  const digest = createHash("sha256").update(JSON.stringify(["visor-companion-v1", forumId, tenant, owner, machineId])).digest("hex");
  return "vc-" + digest.slice(0, 56);
}

type Reservation = { owner: string; name: string };

function decodeReservations(bytes: Uint8Array): Reservation[] {
  if (bytes.byteLength > 40_960) throw new Error("Invalid Visor reservation index");
  const entries = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!Array.isArray(entries) || entries.length > MAX_VISOR_TENANT_RECORDS) throw new Error("Invalid Visor reservation index");
  const names = new Set<string>();
  for (const entry of entries) {
    if (!entry || sortedFieldNames(entry).join() !== "name,owner" ||
        typeof entry.owner !== "string" || !/^[a-f0-9]{64}$/.test(entry.owner) ||
        typeof entry.name !== "string" || !/^vc-[a-f0-9]{56}$/.test(entry.name) || names.has(entry.name)) {
      throw new Error("Invalid Visor reservation index");
    }
    names.add(entry.name);
  }
  return entries;
}

async function reserveCompanionRecord(records: RecordStore, tenant: string, owner: string, name: string) {
  const index = "vc-index-" + tenant;
  const ownerKey = createHash("sha256").update(owner).digest("hex");
  for (let attempt = 0; attempt < 3; attempt++) {
    const saved = await records.get("cache", index);
    const reservations = saved ? decodeReservations(saved.bytes) : [];
    if (reservations.some(entry => entry.name === name && entry.owner === ownerKey)) return;
    if (reservations.length >= MAX_VISOR_TENANT_RECORDS ||
        reservations.filter(entry => entry.owner === ownerKey).length >= MAX_VISOR_OWNER_RECORDS) {
      throw new Error("Visor companion set capacity");
    }
    try {
      const next = new TextEncoder().encode(JSON.stringify([...reservations, { owner: ownerKey, name }]));
      await records.put("cache", index, next, saved?.revision ?? null);
      return;
    } catch (error) {
      if (!(error instanceof RecordConflict)) throw error;
    }
  }
  throw new RecordConflict();
}

/** Remove only the exact cache record after its TEST authority has retired. */
export async function retireTestVisorCompanionSet(
  records: RecordStore, tenant: string, owner: string, forum: string, machine: string, signal: AbortSignal,
) {
  if (!uuid.test(tenant) || !uuid.test(machine)) throw new Error("Invalid TEST Visor record scope");
  const name = recordName(forum, tenant, owner, machine);
  const index = "vc-index-" + tenant;
  const ownerKey = createHash("sha256").update(owner).digest("hex");
  const forumKey = createHash("sha256").update(forum).digest("hex");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const record = await records.get("cache", name, signal);
      if (record) {
        if (decode(record.bytes).forum !== forumKey) throw new Error("TEST Visor record differs");
        await records.delete("cache", name, record.revision, signal);
      }
      const saved = await records.get("cache", index, signal);
      if (!saved) return;
      const reservations = decodeReservations(saved.bytes);
      const entry = reservations.find(row => row.name === name);
      if (!entry) return;
      if (entry.owner !== ownerKey) throw new Error("TEST Visor reservation differs");
      const next = reservations.filter(row => row.name !== name);
      await records.put("cache", index, new TextEncoder().encode(JSON.stringify(next)), saved.revision, signal);
      return;
    } catch (error) {
      if (!(error instanceof RecordConflict)) throw error;
    }
  }
  throw new RecordConflict();
}

/** Durable companion-set fencing through the tenant record store (Postgres-backed in production). */
export function createRecordVisorCompanionSetStore(records: RecordStore, forumId: string):
  VisorCompanionSetStore & { readRoster(tenant: string, owner: string): Promise<readonly VisorRosterMember[]> } {
  if (typeof forumId !== "string" || !forumId.startsWith("forum_")) throw new Error("Live forum scope required");
  const forum = createHash("sha256").update(forumId).digest("hex");
  return Object.freeze({
    async readRoster(tenant, owner) {
      if (!uuid.test(tenant)) throw new Error("Invalid Visor roster scope");
      const saved = await records.get("cache", "vc-index-" + tenant);
      if (!saved) return [];
      const ownerKey = createHash("sha256").update(owner).digest("hex");
      const reservations = decodeReservations(saved.bytes).filter(entry => entry.owner === ownerKey);
      if (reservations.length > MAX_VISOR_OWNER_RECORDS) throw new Error("Visor roster capacity");
      const rosters = await Promise.all(reservations.map(async ({ name }) => {
        const record = await records.get("cache", name);
        const snapshot = record ? decode(record.bytes) : null;
        return snapshot?.forum === forum ? snapshot.roster ?? [] : [];
      }));
      const members = new Map<string, VisorRosterMember>();
      for (const roster of rosters) {
        for (const row of roster) {
          if (!members.has(row.principal) || row.role === "companion") members.set(row.principal, row);
        }
      }
      return [...members.values()].sort((left, right) => left.principal.localeCompare(right.principal));
    },
    async read(tenant, owner, machineId) {
      if (!uuid.test(tenant) || !uuid.test(machineId)) throw new Error("Invalid visor companion scope");
      const saved = await records.get("cache", recordName(forumId, tenant, owner, machineId));
      return saved
        ? { snapshot: decode(saved.bytes), revision: saved.revision }
        : { snapshot: null, revision: null };
    },
    async write(tenant, owner, machineId, snapshot, expectedRevision) {
      if (!uuid.test(tenant) || !uuid.test(machineId)) throw new Error("Invalid visor companion scope");
      const name = recordName(forumId, tenant, owner, machineId);
      const body = encode(snapshot, forum);
      // Claim a durable slot before creating data. Keep the slot after failures
      // so retrying the same machine reuses it and its generation fence.
      if (expectedRevision === null) await reserveCompanionRecord(records, tenant, owner, name);
      await records.put("cache", name, body, expectedRevision);
    },
  });
}

/** Tests only: two instances over one backing store model separate processes. */
export function createMemoryVisorCompanionSetStore(): VisorCompanionSetStore & { clear(): void } {
  const rows = new Map<string, VisorCompanionSetSnapshot>();
  const revisions = new Map<string, string>();
  let sequence = 0;
  const key = (tenant: string, owner: string, machineId: string) => JSON.stringify([tenant, owner, machineId]);
  return {
    async read(tenant, owner, machineId) {
      const id = key(tenant, owner, machineId);
      const hit = rows.get(id);
      return hit
        ? { snapshot: structuredClone({ ...hit, companions: new Map(hit.companions),
          retired: new Map([...hit.retired.entries()].map(([id, rows]) => [id, [...rows]])) }),
          revision: revisions.get(id) ?? null }
        : { snapshot: null, revision: null };
    },
    async write(tenant, owner, machineId, snapshot, expectedRevision) {
      const id = key(tenant, owner, machineId);
      const current = revisions.get(id) ?? null;
      if (expectedRevision === null) { if (current) throw new RecordConflict(); }
      else if (current !== expectedRevision) throw new RecordConflict();
      const revision = (++sequence).toString(16).padStart(64, "0");
      revisions.set(id, revision);
      rows.set(id, structuredClone({
        ...snapshot, companions: new Map(snapshot.companions),
        retired: new Map([...snapshot.retired.entries()].map(([id, rows]) => [id, [...rows]])),
      }));
    },
    clear() { rows.clear(); revisions.clear(); sequence = 0; },
  };
}

export function createSimulatedRecordStore(): RecordStore & { clear(): void } {
  const rows = new Map<string, { bytes: Uint8Array; revision: string }>();
  let sequence = 0;
  const bucket = (namespace: string, name: string) => `${namespace}/${name}`;
  return {
    async get(namespace, name) {
      const hit = rows.get(bucket(namespace, name));
      return hit ? { bytes: new Uint8Array(hit.bytes), revision: hit.revision } : null;
    },
    async put(namespace, name, bytes, expected) {
      const id = bucket(namespace, name);
      const current = rows.get(id);
      if (expected === null) { if (current) throw new RecordConflict(); }
      else if (!current || current.revision !== expected) throw new RecordConflict();
      const revision = (++sequence).toString(16).padStart(64, "0");
      rows.set(id, { bytes: new Uint8Array(bytes), revision });
      return revision;
    },
    async delete(namespace, name, expected) {
      const id = bucket(namespace, name);
      const current = rows.get(id);
      if (!current || current.revision !== expected) throw new RecordConflict();
      rows.delete(id);
    },
    clear() { rows.clear(); sequence = 0; },
  };
}
