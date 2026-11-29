import type { SquadForumMetaRecord } from "./squad-forum-meta";

export interface SquadForumMetaStore {
  get(forumId: string): Promise<SquadForumMetaRecord | null>;
  put(record: SquadForumMetaRecord): Promise<void>;
}

export function createMemorySquadForumMetaStore(initial?: ReadonlyMap<string, SquadForumMetaRecord>): SquadForumMetaStore {
  const table = new Map(initial);
  return {
    async get(forumId) {
      return table.get(forumId) ?? null;
    },
    async put(record) {
      table.set(record.forumId, Object.freeze({ ...record }));
    },
  };
}

let runtimeStore: SquadForumMetaStore = createMemorySquadForumMetaStore();

export function registerSquadForumMetaStore(store: SquadForumMetaStore): void {
  runtimeStore = store;
}

export function getSquadForumMetaStore(): SquadForumMetaStore {
  return runtimeStore;
}

export function resetSquadForumMetaStoreForTests(): void {
  runtimeStore = createMemorySquadForumMetaStore();
}