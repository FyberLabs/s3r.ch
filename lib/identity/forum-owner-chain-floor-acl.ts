import { createAclGraphTransport, StatementSourceConflict, type AclStatementConfig } from "../acl-graph-source-server";
import type { ForumOwnerChainFloor, ForumOwnerChainFloorStore, OwnerChainFloorChange } from "./forum-owner-chain-floor";

const aclStores = new WeakSet<ForumOwnerChainFloorStore>();

export function isAclForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore): boolean {
  return aclStores.has(store);
}

export function parseAclOwnerChainFloor(value: unknown): ForumOwnerChainFloor | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3 ||
      !Object.hasOwn(value, "minSeq") || !Object.hasOwn(value, "headSeq") || !Object.hasOwn(value, "headId")) {
    throw Error("Invalid owner-chain floor response");
  }
  const { minSeq, headSeq, headId } = value as ForumOwnerChainFloor;
  if (!Number.isSafeInteger(minSeq) || !Number.isSafeInteger(headSeq) || minSeq < 0 || headSeq < minSeq ||
      typeof headId !== "string" || !/^[a-f0-9]{64}$/.test(headId)) {
    throw Error("Invalid owner-chain floor response");
  }
  return Object.freeze({ minSeq, headSeq, headId });
}

export function createAclForumOwnerChainFloorStore(config: AclStatementConfig, fetcher?: typeof fetch) {
  const call = createAclGraphTransport(config, "statements", fetcher);

  async function advance(operation: "owner-chain-floor-advance" | "owner-chain-floors-advance", body: unknown) {
    try {
      const result = await call(operation, body);
      if (!result || Object.keys(result).join() !== "ok" || result.ok !== true) {
        throw Error("Invalid owner-chain floor advance response");
      }
      return true;
    } catch (error) {
      if (error instanceof StatementSourceConflict) return false;
      throw error;
    }
  }

  const store = Object.freeze({
    get(): never {
      throw Error("ACL owner-chain floors require a fresh read");
    },
    async readFresh(principal: string) {
      const result = await call("owner-chain-floor-read", { principal });
      if (!result || Object.keys(result).length !== 2 || result.initialized !== true || !Object.hasOwn(result, "floor")) {
        throw Error("Invalid or uninitialized owner-chain floor response");
      }
      return parseAclOwnerChainFloor(result.floor);
    },
    async readFreshBatch(principals: readonly string[]) {
      const result = await call("owner-chain-floors-read", { principals });
      if (!result || Object.keys(result).length !== 2 || result.initialized !== true ||
          !Array.isArray(result.floors) || result.floors.length !== principals.length) {
        throw Error("Invalid or uninitialized owner-chain floors response");
      }
      return result.floors.map(parseAclOwnerChainFloor);
    },
    advance(principal: string, expectedPrev: ForumOwnerChainFloor | null, next: ForumOwnerChainFloor) {
      return advance("owner-chain-floor-advance", { principal, expectedPrev, next });
    },
    advanceBatch(changes: readonly OwnerChainFloorChange[]) {
      return advance("owner-chain-floors-advance", { changes });
    },
  });
  aclStores.add(store);
  return store;
}
