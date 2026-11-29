import type { SquadForumMetaRecord } from "./squad-forum-meta";

export type SquadForumMetaRow = Readonly<{
  record: SquadForumMetaRecord;
  ownerSignOff: string;
}>;

export interface SquadForumMetaSource {
  read(forumId: string): Promise<SquadForumMetaRow | null>;
  write?(row: SquadForumMetaRow): Promise<void>;
}

const META_SOURCE_KEY = Symbol.for("s3rch.squadForumMetaSource.harness.v1");

type MetaHarnessCell = { source: SquadForumMetaSource | null };

type GlobalMetaHarness = typeof globalThis & {
  [META_SOURCE_KEY]?: MetaHarnessCell;
};

function metaCell(): MetaHarnessCell {
  const bag = globalThis as GlobalMetaHarness;
  if (!Object.prototype.hasOwnProperty.call(bag, META_SOURCE_KEY)) {
    Object.defineProperty(bag, META_SOURCE_KEY, {
      value: { source: null } satisfies MetaHarnessCell,
      writable: true,
      enumerable: false,
      configurable: false,
    });
  }
  return bag[META_SOURCE_KEY]!;
}

export function registerSquadForumMetaSource(source: SquadForumMetaSource): void {
  const cell = metaCell();
  if (cell.source) throw new Error("Squad forum meta source already registered");
  cell.source = source;
}

export function resolveSquadForumMetaSource(explicit?: SquadForumMetaSource): SquadForumMetaSource {
  if (explicit) return explicit;
  const source = metaCell().source;
  if (!source) {
    throw new Error(
      "Squad forum meta source is not configured; bootstrap production runtime or pass an explicit source",
    );
  }
  return source;
}