import type { GunRoot } from "./gun-server";
import { putForumSoulAcknowledged, forumSoulNode } from "./forum-transport";
import {
  parseSquadForumMetaRecord,
  squadForumMetaSeqSoul,
  squadForumMetaSoul,
  type SquadForumMetaRecord,
} from "./squad-forum-meta";
import type { SquadForumMetaRow, SquadForumMetaSource } from "./squad-forum-meta-store";

export type SquadForumMetaWire = SquadForumMetaRecord & { ownerSignOff: string };

export function encodeSquadForumMetaWire(row: SquadForumMetaRow): SquadForumMetaWire {
  return Object.freeze({
    ...row.record,
    ownerSignOff: row.ownerSignOff,
  });
}

export function parseSquadForumMetaWire(input: unknown): SquadForumMetaRow | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const bag = input as Record<string, unknown>;
  const ownerSignOff = bag.ownerSignOff;
  if (typeof ownerSignOff !== "string" || !ownerSignOff) return null;
  const { ownerSignOff: _ignored, ...rest } = bag;
  const record = parseSquadForumMetaRecord(rest);
  if (!record) return null;
  return Object.freeze({ record, ownerSignOff });
}

function readGunOnce(gun: GunRoot, soul: string): Promise<unknown> {
  return new Promise(resolve => {
    const node = forumSoulNode(gun, soul);
    if (!node) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (value: unknown) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    node.once((data: unknown) => finish(data));
    setTimeout(() => finish(null), 2_000);
  });
}

function pickHighestMetaRow(rows: readonly (SquadForumMetaRow | null)[]): SquadForumMetaRow | null {
  let best: SquadForumMetaRow | null = null;
  for (const row of rows) {
    if (!row) continue;
    if (!best || row.record.seq > best.record.seq) best = row;
  }
  return best;
}

function readGunMetaChildren(gun: GunRoot, forumId: string): Promise<SquadForumMetaRow | null> {
  return new Promise(resolve => {
    const base = forumSoulNode(gun, squadForumMetaSoul(forumId));
    if (!base?.map) {
      resolve(null);
      return;
    }
    const rows: SquadForumMetaRow[] = [];
    let pending = 1;
    const done = () => {
      pending--;
      if (pending <= 0) resolve(pickHighestMetaRow(rows));
    };
    base.map().once((data: unknown, key?: string) => {
      if (!key || key === "_") return;
      pending++;
      const seq = Number(key);
      if (Number.isSafeInteger(seq) && seq >= 1) {
        const row = parseSquadForumMetaWire(data);
        if (row) rows.push(row);
      }
      done();
    });
    done();
    setTimeout(() => resolve(pickHighestMetaRow(rows)), 2_000);
  });
}

async function readGraphMetaHighest(gun: GunRoot, forumId: string): Promise<SquadForumMetaRow | null> {
  const byChild = await readGunMetaChildren(gun, forumId);
  const legacy = parseSquadForumMetaWire(await readGunOnce(gun, squadForumMetaSoul(forumId)));
  return pickHighestMetaRow([byChild, legacy]);
}

export function createSquadForumMetaGraphSource(gun: GunRoot | null): SquadForumMetaSource {
  return {
    async read(forumId) {
      if (!gun) return null;
      return readGraphMetaHighest(gun, forumId);
    },
    async write(row) {
      if (!gun) throw new Error("Gun graph is not available for squad forum meta publish");
      const wire = encodeSquadForumMetaWire(row);
      const ok = await putForumSoulAcknowledged(
        gun,
        squadForumMetaSeqSoul(row.record.forumId, row.record.seq),
        wire,
        true,
      );
      if (!ok) throw new Error("Squad forum meta graph publish failed");
    },
  };
}

/** In-memory graph nodes for harnesses (simulates restart via a second source on the same map). */
export function createHarnessSquadForumMetaGraphSource(
  nodes: Map<string, unknown>,
): SquadForumMetaSource {
  const readHighest = (forumId: string): SquadForumMetaRow | null => {
    const prefix = `${squadForumMetaSoul(forumId)}/`;
    const rows: (SquadForumMetaRow | null)[] = [
      parseSquadForumMetaWire(nodes.get(squadForumMetaSoul(forumId)) ?? null),
    ];
    for (const [key, wire] of nodes) {
      if (!key.startsWith(prefix)) continue;
      rows.push(parseSquadForumMetaWire(wire));
    }
    return pickHighestMetaRow(rows);
  };
  return {
    async read(forumId) {
      return readHighest(forumId);
    },
    async write(row) {
      nodes.set(squadForumMetaSeqSoul(row.record.forumId, row.record.seq), encodeSquadForumMetaWire(row));
    },
  };
}

const CACHE_TTL_MS = 5_000;

type CacheEntry = { wire: unknown; readAt: number };

export function withVerifiedReadCache(source: SquadForumMetaSource): SquadForumMetaSource {
  const cache = new Map<string, CacheEntry>();
  return {
    async read(forumId) {
      const now = Date.now();
      const hit = cache.get(forumId);
      if (hit && now - hit.readAt < CACHE_TTL_MS) {
        return parseSquadForumMetaWire(hit.wire);
      }
      const fresh = await source.read(forumId);
      if (fresh) {
        cache.set(forumId, { wire: encodeSquadForumMetaWire(fresh), readAt: now });
      }
      return fresh;
    },
    write: async row => {
      await (source.write?.(row) ?? Promise.resolve());
    },
  };
}