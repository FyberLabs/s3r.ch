import { serviceSecret } from "./service-secret";
import { ManagedIdentityCredential } from "@azure/identity";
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

type KeyStatus = "available" | "missing" | "denied" | "unavailable";

function logStatementKeyStatus(status: KeyStatus) {
  const revision = process.env.APP_BUILD_REVISION ?? "";
  console.info(JSON.stringify({
    event: "s3rch.squad.statement-key",
    revision: /^[a-f0-9]{40}$/.test(revision) ? revision : null,
    setting: "S3RCH_SERVICE_CREDENTIAL",
    status,
  }));
}

/** Read the optional credential in the background without holding web startup. */
export async function observeStartupStatementKey(env = process.env, fetcher: typeof fetch = fetch) {
  const uri = env.S3RCH_STATEMENT_SOURCE_KEY_VAULT_URI;
  if (env.S3RCH_AUTHORITY_BACKEND !== "acl" || !uri || !env.AZURE_CLIENT_ID ||
      serviceSecret(env, "S3RCH_SERVICE_CREDENTIAL")) return;
  const signal = AbortSignal.timeout(2500);
  let status: KeyStatus = "unavailable";
  try {
    await vaultStatementKey(uri, env.AZURE_CLIENT_ID, fetcher, outcome => { status = outcome; })(signal);
  } catch {
    // A failed optional lookup is logged below. Web initialization continues.
  }
  logStatementKeyStatus(status);
}

export function aclStatementConfig(
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = (url, init) => globalThis.fetch(url, init),
) {
  const backend = env.S3RCH_AUTHORITY_BACKEND;
  if (!backend || backend === "legacy") return undefined;
  if (backend !== "acl") throw Error("Unknown authority backend");
  const inlineKey = serviceSecret(env, "S3RCH_SERVICE_CREDENTIAL");
  const secretUri = env.S3RCH_STATEMENT_SOURCE_KEY_VAULT_URI;
  const statementKey = secretUri ? vaultStatementKey(secretUri, env.AZURE_CLIENT_ID, fetcher) : inlineKey;
  const config = { origin: env.S3RCH_STATEMENT_SOURCE_ORIGIN, tenant: env.S3RCH_STATEMENT_SOURCE_TENANT_ID,
    scope: env.S3RCH_STATEMENT_SOURCE_SCOPE, apiKey: statementKey };
  if (Object.values(config).some(value => !value)) throw Error("Statement source not configured");
  return config as AclStatementConfig;
}

export function configuredAclStatementSource(
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = (url, init) => globalThis.fetch(url, init),
) {
  const config = aclStatementConfig(env, fetcher);
  return config && createAclStatementSource(config, fetcher);
}

export function vaultStatementKey(uri: string, clientId: string | undefined, fetcher: typeof fetch,
  log = logStatementKeyStatus): StatementKeyReader {
  const url = new URL(uri);
  if (uri !== url.origin + url.pathname || url.protocol !== "https:" || url.port ||
    !/^[a-z][a-z0-9-]{1,22}[a-z0-9]\.vault\.azure\.net$/.test(url.hostname) ||
    !/^\/secrets\/[a-zA-Z0-9-]{1,127}$/.test(url.pathname) || !clientId) {
    throw Error("Invalid statement source Key Vault configuration");
  }
  url.searchParams.set("api-version", "7.4");
  const credential = new ManagedIdentityCredential({ clientId });
  let cached: { value: string; expires: number } | undefined;
  let reported: KeyStatus | undefined;
  const report = (status: KeyStatus) => {
    if (reported === status) return;
    reported = status;
    log(status);
  };
  return async (signal) => {
    signal.throwIfAborted();
    if (cached && Date.now() < cached.expires) return cached.value;
    let failure: "missing" | "denied" | "unavailable" = "unavailable";
    try {
      const token = await credential.getToken("https://vault.azure.net/.default", { abortSignal: signal });
      signal.throwIfAborted();
      const response = await fetcher(url, {
        signal, redirect: "error", cache: "no-store", credentials: "omit",
        headers: { Authorization: "Bearer " + token.token },
      });
      if (!response.ok) {
        await response.body?.cancel();
        failure = response.status === 404 ? "missing" : response.status === 403 ? "denied" : "unavailable";
        throw Error("Statement source key unavailable");
      }
      const { value } = await response.json();
      signal.throwIfAborted();
      if (typeof value !== "string" || !/^[\x21-\x7e]{1,4096}$/.test(value)) {
        throw Error("Statement source key unavailable");
      }
      cached = { value, expires: Date.now() + 30_000 };
      report("available");
      return value;
    } catch (error) {
      if (!signal.aborted) report(failure);
      throw error;
    }
  };
}
