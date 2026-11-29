import type { SquadForumMetaRecord } from "./squad-forum-meta";

export type SquadForumMetaRow = Readonly<{
  record: SquadForumMetaRecord;
  ownerSignOff: string;
}>;

export interface SquadForumMetaSource {
  read(forumId: string): Promise<SquadForumMetaRow | null>;
  write?(row: SquadForumMetaRow): Promise<void>;
}

let productionSource: SquadForumMetaSource | null = null;

export function registerSquadForumMetaSource(source: SquadForumMetaSource): void {
  if (productionSource) throw new Error("Squad forum meta source already registered");
  productionSource = source;
}

export function resolveSquadForumMetaSource(explicit?: SquadForumMetaSource): SquadForumMetaSource {
  if (explicit) return explicit;
  if (!productionSource) {
    throw new Error(
      "Squad forum meta source is not configured; bootstrap production runtime or pass an explicit source",
    );
  }
  return productionSource;
}

/** Test harness: clear registered production meta source between cases. */
export function resetSquadForumMetaSourceForTests(): void {
  productionSource = null;
}