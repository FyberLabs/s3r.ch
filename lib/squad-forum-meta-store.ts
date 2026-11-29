import type { SquadForumMetaRecord } from "./squad-forum-meta";

export type SquadForumMetaRow = Readonly<{
  record: SquadForumMetaRecord;
  ownerSignOff: string;
}>;

export interface SquadForumMetaSource {
  read(forumId: string): Promise<SquadForumMetaRow | null>;
  write?(row: SquadForumMetaRow): Promise<void>;
}

/** Shared across Next standalone bundles (instrumentation + route handlers). */
const META_SOURCE_REGISTRY = Symbol.for("s3rch.squadForumMetaSource.runtime.v1");

type MetaRegistryCell = { source: SquadForumMetaSource | null };
const registryCell: MetaRegistryCell = { source: null };

type GlobalMetaRegistry = typeof globalThis & {
  [META_SOURCE_REGISTRY]?: MetaRegistryCell;
};

function registry(): MetaRegistryCell | null {
  const bag = globalThis as GlobalMetaRegistry;
  if (!Object.prototype.hasOwnProperty.call(bag, META_SOURCE_REGISTRY)) return null;
  const cell = bag[META_SOURCE_REGISTRY];
  return cell && typeof cell === "object" ? cell : null;
}

function ensureRegistryCell(): MetaRegistryCell {
  const existing = registry();
  if (existing) {
    if (existing !== registryCell) {
      throw new Error("Squad forum meta registry was planted before startup");
    }
    return existing;
  }
  const bag = globalThis as GlobalMetaRegistry;
  Object.defineProperty(bag, META_SOURCE_REGISTRY, {
    value: registryCell,
    writable: false,
    configurable: false,
    enumerable: false,
  });
  return registryCell;
}

function readRegisteredSource(): SquadForumMetaSource | null {
  return registry()?.source ?? null;
}

export function registerSquadForumMetaSource(source: SquadForumMetaSource): void {
  const cell = ensureRegistryCell();
  if (cell.source) throw new Error("Squad forum meta source already registered");
  cell.source = source;
}

export function resolveSquadForumMetaSource(explicit?: SquadForumMetaSource): SquadForumMetaSource {
  if (explicit) return explicit;
  const source = readRegisteredSource();
  if (!source) {
    throw new Error(
      "Squad forum meta source is not configured; bootstrap production runtime or pass an explicit source",
    );
  }
  return source;
}