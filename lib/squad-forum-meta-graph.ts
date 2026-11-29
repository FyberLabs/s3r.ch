import type { GunRoot } from "./gun-server";
import { putForumSoul, forumSoulNode } from "./forum-transport";
import {
  parseSquadForumMetaRecord,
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

export function createSquadForumMetaGraphSource(gun: GunRoot | null): SquadForumMetaSource {
  return {
    async read(forumId) {
      if (!gun) return null;
      const wire = await readGunOnce(gun, squadForumMetaSoul(forumId));
      return parseSquadForumMetaWire(wire);
    },
    async write(row) {
      if (!gun) throw new Error("Gun graph is not available for squad forum meta publish");
      const wire = encodeSquadForumMetaWire(row);
      const ok = putForumSoul(gun, squadForumMetaSoul(row.record.forumId), wire, true);
      if (!ok) throw new Error("Squad forum meta graph publish failed");
    },
  };
}

/** In-memory graph nodes for harnesses (simulates restart via a second source on the same map). */
export function createHarnessSquadForumMetaGraphSource(
  nodes: Map<string, unknown>,
): SquadForumMetaSource {
  const soul = (forumId: string) => squadForumMetaSoul(forumId);
  return {
    async read(forumId) {
      return parseSquadForumMetaWire(nodes.get(soul(forumId)) ?? null);
    },
    async write(row) {
      nodes.set(soul(row.record.forumId), encodeSquadForumMetaWire(row));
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
      } else {
        cache.delete(forumId);
      }
      return fresh;
    },
    write: row => source.write?.(row) ?? Promise.resolve(),
  };
}