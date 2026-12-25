import { parseOwnerRotate } from "sociacl-ids/owner-chain";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { createAclGraphSource, createAclGraphTransport, StatementSourceConflict, StatementSourceRefused,
  type AclStatementConfig, type StatementKeyReader } from "./acl-graph-source-server";
import type { ManagedArtifactPublication } from "./squad-managed-artifact";
import { isSeaPubkey } from "./identity/forum-check";
import { parseAclOwnerChainFloor } from "./identity/forum-owner-chain-floor-acl";
export { StatementSourceConflict, type AclStatementConfig } from "./acl-graph-source-server";

export function createAclStatementSource(
  input: AclStatementConfig,
  fetcher: typeof fetch = (url, init) => globalThis.fetch(url, init),
  clock = () => Math.floor(Date.now() / 1000),
) {
  const source = createAclGraphSource(input, "statements", fetcher, clock);
  const call = createAclGraphTransport(input, "statements", fetcher);
  return Object.freeze({ ...source, async authorizeManagedArtifact(publication: ManagedArtifactPublication, signal: AbortSignal) {
    try {
      const decision = await call("forum-publication", publication, signal);
      if (!decision || Object.keys(decision).sort((left, right) => left.localeCompare(right, "en")).join() !== "digest,version" ||
          decision.version !== 1 || decision.digest !== publication.digest) throw Error("Invalid ACL publication decision");
      return "accepted" as const;
    } catch (error) {
      if (error instanceof StatementSourceRefused) return "refused" as const;
      if (error instanceof StatementSourceConflict) return "conflict" as const;
      throw error;
    }
  }, async resolveOwnerChain(key: string, at: number) {
    const current = () => {
      if (clock() !== at) throw new StatementSourceConflict();
    };
    current();
    const result = await call("owner-chain-resolve", { key, evaluatedAt: at }, undefined, current);
    current();
    if (!result || !Object.hasOwn(result, "evaluatedAt") || result.evaluatedAt !== at) {
      throw Error("Invalid ACL owner-chain evaluation");
    }
    const fieldCount = Object.keys(result).length;
    if (!Object.hasOwn(result, "principal")) throw Error("Invalid ACL owner-chain principal");
    if (result.principal === null && fieldCount === 2) return null;
    if (fieldCount !== 5 || !Object.hasOwn(result, "before") || !Object.hasOwn(result, "floor") ||
        typeof result.principal !== "string" || !isSeaPubkey(result.principal) ||
        !Object.hasOwn(result, "fence") || typeof result.fence !== "string" || !/^[a-f0-9]{64}$/.test(result.fence)) {
      throw Error("Invalid ACL owner-chain resolution");
    }
    const before = parseAclOwnerChainFloor(result.before), floor = parseAclOwnerChainFloor(result.floor);
    if (before && (!floor || floor.minSeq < before.minSeq || floor.headSeq < before.headSeq ||
        (floor.headSeq === before.headSeq && floor.headId !== before.headId))) {
      throw Error("Invalid ACL owner-chain readback");
    }
    return result.principal;
  }, async read(at: number, signal: AbortSignal, now?: () => number) {
    const result = await source.read(at, signal, now);
    for (const account of result.snapshot.history.accounts) {
      if (!account || typeof account.principal !== "string" || !Array.isArray(account.rotations) ||
          account.rotations.some((record: unknown) => {
            const rotation = parseOwnerRotate(record);
            return !rotation.ok || rotation.value.principal !== account.principal;
          })) throw Error("Invalid ACL statement owner-chain history");
    }
    return { ...result, snapshot: result.snapshot as ForumAuthoritySnapshot };
  } });
}

