import type { LinkedSessionSource } from "./linked-session-admission";
import { parseLinkedCredential, type LinkedCredential } from "./owner-credential-resolution";
import { readBoundedIdentityJson } from "./bounded-json";

export type AclCredentialConfig = Readonly<{ origin: string; tenant: string; source: string; apiKey: string }>;
const uuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v) && v !== "00000000-0000-0000-0000-000000000000";
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("Invalid credential source response");
  return v as Record<string, unknown>;
};
const canonical = (value: unknown): string => JSON.stringify(value, (_, item) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const sameRows = (left: readonly unknown[], right: readonly unknown[]) =>
  JSON.stringify(left.map(canonical).sort()) === JSON.stringify(right.map(canonical).sort());
/** The fixed ACL source enumerates credentials across its entire authority domain. */
export function createAclCredentialSource(input: AclCredentialConfig,
  fetcher: typeof fetch = fetch, clock = () => Math.floor(Date.now() / 1000)): LinkedSessionSource {
  const config = Object.freeze({ ...input });
  const origin = new URL(config.origin);
  if (Object.keys(config).sort().join() !== "apiKey,origin,source,tenant" || origin.protocol !== "https:" ||
      origin.origin !== config.origin || origin.port || origin.username || origin.password || !uuid(config.tenant) ||
      !uuid(config.source) || !/^[\x21-\x7e]{1,4096}$/.test(config.apiKey)) throw Error("Invalid credential source configuration");
  return Object.freeze({ async read(credential: LinkedCredential, at: number, parent: AbortSignal) {
    const selected = parseLinkedCredential(credential);
    if (!selected || !Number.isSafeInteger(at) || at < 0 || clock() !== at) throw Error("Invalid credential evaluation");
    const signal = AbortSignal.any([parent, AbortSignal.timeout(5000)]);
    let response: Response | undefined;
    const bounded = <T>(work: Promise<T>) => new Promise<T>((resolve, reject) => {
      const abort = () => reject(Error("Credential source cancelled"));
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
    try {
      signal.throwIfAborted();
      response = await bounded(fetcher(config.origin + "/api/v1/acl/sociacl/credential-source/read", {
        method: "POST", redirect: "error", cache: "no-store", credentials: "omit", signal,
        headers: { "X-Api-Key": config.apiKey, "X-Tenant-ID": config.tenant, "Content-Type": "application/json", "Accept-Encoding": "identity" },
        body: JSON.stringify({ version: 2, credential: selected, evaluatedAt: at }),
      }).then(value => { if (signal.aborted) { void value.body?.cancel().catch(() => {}); signal.throwIfAborted(); } return value; }));
      signal.throwIfAborted();
      if (!response) throw Error("Missing credential source response");
      if (response.status !== 200 || response.headers.get("content-type")?.split(";")[0] !== "application/json" ||
          ![null, "identity"].includes(response.headers.get("content-encoding"))) throw Error("Unavailable credential source");
      const value = record(await bounded(readBoundedIdentityJson(response, 4 * 1024 * 1024, signal)));
      if (Object.keys(value).sort().join() !== "authorityDigest,snapshot,source,tenant,version" || value.version !== 2 ||
          value.tenant !== config.tenant || value.source !== config.source || typeof value.authorityDigest !== "string" ||
          !/^[a-f0-9]{64}$/.test(value.authorityDigest)) throw Error("Foreign credential source");
      const snapshot = record(value.snapshot), echoed = parseLinkedCredential(snapshot.credential);
      if (Object.keys(snapshot).sort().join() !== "completeThrough,credential,history,links,revocations" || snapshot.completeThrough !== at ||
          JSON.stringify(echoed) !== JSON.stringify(selected) || !Array.isArray(snapshot.links) || snapshot.links.length > 128 ||
          !Array.isArray(snapshot.revocations) || snapshot.revocations.length > 1024) throw Error("Incomplete credential source");
      const history = record(snapshot.history);
      if (Object.keys(history).sort().join() !== "accounts,completeThrough,links" || history.completeThrough !== at ||
          !Array.isArray(history.links) || history.links.length > 128 || !Array.isArray(history.accounts) || history.accounts.length > 64)
        throw Error("Incomplete credential history");
      const matching = history.links.filter(raw => {
        const row = record(raw);
        if (selected.kind === "wallet") return row.kind === "wallet" && row.address === selected.address;
        if (row.kind !== "oidc") return false;
        const cred = record(row.cred);
        return cred.iss === selected.iss && cred.tenant === selected.tenant && cred.sub === selected.sub;
      });
      if (!sameRows(matching, snapshot.links)) throw Error("Incomplete credential candidates");
      const revocations = history.accounts.flatMap(raw => {
        const account = record(raw);
        if (!Array.isArray(account.revocations) || account.revocations.length > 32) throw Error("Invalid credential revocations");
        return account.revocations;
      });
      if (revocations.length > 1024 || !sameRows(revocations, snapshot.revocations)) throw Error("Incomplete credential revocations");
      signal.throwIfAborted();
      if (clock() !== at) throw Error("Credential source expired");
      return { completeThrough: at, links: matching, accounts: history.accounts };
    } finally {
      if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
    }
  } });
}
