import { hasExactFields } from "./identity/exact-fields";
import type { PlaneForumUpdateAuthority } from "./forum-bot-statement-admission";
import type { ForumRecoverySnapshot } from "./identity/forum-recovery-history";
export type ProtectedGraphSnapshot = Readonly<{ completeThrough: number; history: ForumRecoverySnapshot; rows: readonly unknown[]; audience?: string }>;

export const MAX_PROTECTED_GRAPH_ROWS = 1024;

export class StatementSourceConflict extends Error {}
export class StatementSourceRefused extends Error {}
export type StatementKeyReader = (signal: AbortSignal) => Promise<string>;
export type AclStatementConfig = Readonly<{ origin: string; tenant: string; apiKey: string | StatementKeyReader; scope: string }>;
function validKey(value: unknown): value is string {
  return typeof value === "string" && /^[\x21-\x7e]{1,4096}$/.test(value);
}
type Operation = "snapshot" | "append" | "forum-update" | "forum-publication" | "test-signup" | "test-signup-actor" | "test-squad-retirement" | "test-squad-controller" |
  "owner-chain-floor-read" | "owner-chain-floor-advance" | "owner-chain-floors-read" | "owner-chain-floors-advance" |
  "owner-chain-resolve";

export function createAclGraphTransport(
  input: AclStatementConfig,
  collection: "statements" | "delegations",
  fetcher: typeof fetch = (url, init) => globalThis.fetch(url, init),
) {
  if (!["statements", "delegations"].includes(collection)) throw Error("Invalid graph collection");
  const config = Object.freeze({ ...input });
  if (Object.values(config).length !== 4 || [config.origin, config.tenant, config.scope].some(value => typeof value !== "string"))
    throw Error("Invalid statement source configuration");
  const origin = new URL(config.origin);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" ||
      origin.port || origin.search || origin.hash || origin.origin !== config.origin ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(config.tenant) ||
      config.tenant === "00000000-0000-0000-0000-000000000000" || !/^[A-Za-z0-9_-]{1,128}$/.test(config.scope) ||
      (typeof config.apiKey !== "function" && !validKey(config.apiKey))) throw Error("Invalid statement source configuration");
  const base = origin.origin + "/api/v1/acl/sociacl/" + collection + "/" + config.scope + "/";
  return async (operation: Operation, body: unknown, parent?: AbortSignal, beforeSend = () => {}) => {
    const timeout = AbortSignal.timeout(operation === "forum-publication" ? 6500
      : operation === "test-signup" || operation === "test-signup-actor" ? 5000 : 1500);
    const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
    const bounded = <T>(work: Promise<T>) => new Promise<T>((resolve, reject) => {
      const abort = () => reject(Error("Statement source cancelled"));
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
    let response: Response | undefined;
    try {
      signal.throwIfAborted();
      let apiKey = config.apiKey;
      if (typeof apiKey === "function") {
        apiKey = await bounded(apiKey(signal));
        signal.throwIfAborted();
        if (!validKey(apiKey)) throw Error("Invalid statement source key");
        beforeSend();
      }
      response = await bounded(fetcher(base + operation, { method: "POST", redirect: "error", cache: "no-store",
        credentials: "omit", signal, headers: { "X-Api-Key": apiKey, "X-Tenant-ID": config.tenant,
          "Content-Type": "application/json", "Accept-Encoding": "identity" }, body: JSON.stringify(body) }).then(value => {
          if (signal.aborted) { void value.body?.cancel().catch(() => {}); signal.throwIfAborted(); }
          return value;
        }));
      signal.throwIfAborted();
      if (!response) throw Error("Missing statement source response");
      if ((operation === "forum-update" || operation === "forum-publication") && response.status === 403) throw new StatementSourceRefused();
      if (response.status === 409) throw new StatementSourceConflict();
      if (response.status !== 200 || response.headers.get("content-type")?.split(";")[0] !== "application/json" ||
          ![null, "identity"].includes(response.headers.get("content-encoding")) || !response.body) throw Error();
      const limit = operation === "snapshot" ? 4 * 1024 * 1024 + 4096 :
        operation === "owner-chain-floors-read" ? 24 * 1024 :
          (operation === "test-squad-retirement" || operation === "test-squad-controller") ? 1024 :
          (operation === "owner-chain-resolve" || operation === "forum-publication") ? 1024 : operation === "owner-chain-floor-read" ? 256 : 64;
      const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
      const cancel = () => { void reader.cancel().catch(() => {}); };
      signal.addEventListener("abort", cancel, { once: true });
      try {
        for (;;) {
          signal.throwIfAborted(); const chunk = await bounded(reader.read()); signal.throwIfAborted();
          if (chunk.done) break;
          size += chunk.value.length;
          if (size > limit) throw Error();
          chunks.push(new Uint8Array(chunk.value));
        }
      } finally { signal.removeEventListener("abort", cancel); cancel(); reader.releaseLock(); }
      signal.throwIfAborted();
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    } catch (error) {
      if (error instanceof StatementSourceConflict || error instanceof StatementSourceRefused) throw error;
      throw Error("Trusted statement source unavailable");
    } finally { if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {}); }
  };
}

/** The API supplies a complete, protected owner snapshot. This adapter does
 * not manufacture completeness or retry appends over a changed source. */
export function createAclGraphSource(
  config: AclStatementConfig,
  collection: "statements" | "delegations",
  fetcher?: typeof fetch,
  clock = () => Math.floor(Date.now() / 1000),
) {
  const call = createAclGraphTransport(config, collection, fetcher);
  const tenant = config.tenant;
  const assertEval = (at: number, evalNow: () => number) => {
    if (!Number.isSafeInteger(at) || at < 0 || evalNow() !== at) throw new StatementSourceConflict();
  };
  const atNow = (at: number) => assertEval(at, clock);
  return Object.freeze({
    async read(at: number, signal: AbortSignal, now?: () => number) {
      const evalNow = () => {
        if (clock() !== at) throw new StatementSourceConflict();
        const tick = now?.() ?? clock();
        if (tick !== at) throw new StatementSourceConflict();
        return tick;
      };
      assertEval(at, evalNow);
      const result = await call("snapshot", { evaluatedAt: at }, signal, () => assertEval(at, evalNow));
      assertEval(at, evalNow); signal.throwIfAborted();
      if (!result || !hasExactFields(result, ["fence", "snapshot"]) || typeof result.fence !== "string" || !/^[a-f0-9]{64}$/.test(result.fence) ||
          !result.snapshot || !hasExactFields(result.snapshot, collection === "statements" ? ["completeThrough", "history", "rows"] : ["audience", "completeThrough", "history", "rows"]) ||
          result.snapshot.completeThrough !== at || result.snapshot.history?.completeThrough !== at ||
          !Array.isArray(result.snapshot.rows) || result.snapshot.rows.length > MAX_PROTECTED_GRAPH_ROWS ||
          !Array.isArray(result.snapshot.history.accounts) || result.snapshot.history.accounts.length > 64 ||
          !Array.isArray(result.snapshot.history.links)) throw Error("Invalid statement snapshot");
      return { snapshot: structuredClone(result.snapshot) as ProtectedGraphSnapshot, fence: `${at}.${result.fence}` };
    },
    async commitForumUpdate({ aclFence, update, rows, guard, signal }: Parameters<PlaneForumUpdateAuthority["commit"]>[0]) {
      if (collection !== "statements" || update.tenant !== tenant) return "refused" as const;
      const match = /^(0|[1-9][0-9]{0,15})\.([a-f0-9]{64})$/.exec(aclFence);
      if (!match || rows.length > 65 || Buffer.byteLength(JSON.stringify(rows)) > 65536) return "conflict" as const;
      const evaluatedAt = Number(match[1]);
      atNow(evaluatedAt);
      guard();
      try {
        const result = await call("forum-update", { evaluatedAt, fence: match[2], rows, update }, signal,
          () => { atNow(evaluatedAt); guard(); });
        if (!result || Object.keys(result).join() !== "ok" || result.ok !== true) throw Error("Invalid forum update response");
        return "committed" as const;
      } catch (error) {
        if (error instanceof StatementSourceConflict) return "conflict" as const;
        if (error instanceof StatementSourceRefused) return "refused" as const;
        throw error;
      }
    },
    async append(fence: string, rows: readonly unknown[], guard: () => void, signal: AbortSignal) {
      if (typeof fence !== "string") throw Error("Invalid statement fence");
      const match = /^(0|[1-9][0-9]{0,15})\.([a-f0-9]{64})$/.exec(fence);
      if (!match) throw Error("Invalid statement fence");
      const at = Number(match[1]); atNow(at); signal.throwIfAborted(); guard();
      const saved = structuredClone(rows);
      if (!Array.isArray(saved) || saved.length < 1 || saved.length > 65 || Buffer.byteLength(JSON.stringify(saved)) > 65536)
        throw Error("Invalid statement append");
      try {
        const response = await call("append", { evaluatedAt: at, fence: match[2], rows: saved }, signal,
          () => { atNow(at); guard(); });
        atNow(at); signal.throwIfAborted(); guard();
        if (!response || Object.keys(response).join() !== "ok" || response.ok !== true) throw Error("Invalid statement append response");
        return true;
      } catch (error) { if (error instanceof StatementSourceConflict) return false; throw error; }
    },
  });
}

