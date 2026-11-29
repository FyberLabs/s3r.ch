import type { SquadForumMetaRecord } from "./squad-forum-meta";
import { adoptRegistryCell, readRegistryCell, sealRegistryCell } from "./runtime-registry";

export type SquadForumMetaRow = Readonly<{
  record: SquadForumMetaRecord;
  ownerSignOff: string;
}>;

export interface SquadForumMetaSource {
  read(forumId: string): Promise<SquadForumMetaRow | null>;
  write?(row: SquadForumMetaRow): Promise<void>;
}

const META_SOURCE_REGISTRY = Symbol.for("s3rch.squadForumMetaSource.runtime.v1");

type MetaRegistryCell = { source: SquadForumMetaSource | null };
const registryCell: MetaRegistryCell = { source: null };

function metaCell(): MetaRegistryCell {
  return adoptRegistryCell(
    META_SOURCE_REGISTRY,
    registryCell,
    cell => typeof cell === "object" && (cell.source === null || typeof cell.source === "object"),
    "Squad forum meta registry was planted before startup",
  );
}

function readRegisteredSource(): SquadForumMetaSource | null {
  return readRegistryCell<MetaRegistryCell>(META_SOURCE_REGISTRY)?.source ?? null;
}

export function registerSquadForumMetaSource(source: SquadForumMetaSource): void {
  const cell = metaCell();
  if (cell.source) return;
  cell.source = source;
  sealRegistryCell(cell);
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