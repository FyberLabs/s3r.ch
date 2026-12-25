import { parseAgentDelegation, parseAgentRevocation } from "sociacl-ids";
import { createAclGraphSource, MAX_PROTECTED_GRAPH_ROWS, StatementSourceConflict, type ProtectedGraphSnapshot } from "./acl-graph-source-server";
import { agentSessionConfig } from "./identity/agent-session-config";
import { readBoundedIdentityText } from "./identity/bounded-json";
import { getProductionForumAuthority, type ForumAuthorityConfig, type ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { isForumObjectId } from "./identity/forum-check";
import { squadAgentNoncePrefix } from "./squad-agent-scope";
import { verifyForumKeySignature } from "./identity/forum-key-signature";
import { uniqueJson } from "./identity/forum-witness-json";
import { matchesBrowserOrigin } from "./request-origin";
import { roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import {
  SQUAD_AGENT_GRANT_SECONDS, SQUAD_ARTIFACT_WRITE_SCOPE, VISOR_COMPANION_AGENT_SCOPE, squadEnrollmentScopes, type SquadAgentGrant,
} from "./squad-agent-enrollment";

const MAX_OWNER_DELEGATION_ROWS = 64;

type Journal = Pick<ReturnType<typeof createAclGraphSource>, "read" | "append">;
type Authenticator = (request: Request) => Promise<{ key: string } | null>;
type ForumReader = (at: number, signal: AbortSignal) => Promise<ForumAuthoritySnapshot>;
const exact = (row: unknown, keys: string): row is Record<string, unknown> =>
  !!row && typeof row === "object" && !Array.isArray(row) &&
  Object.keys(row).sort((left, right) => left.localeCompare(right, "en")).join() === keys;

function validScopes(scopes: readonly string[]) {
  const allowed = squadEnrollmentScopes(scopes.includes(VISOR_COMPANION_AGENT_SCOPE), scopes.includes(SQUAD_ARTIFACT_WRITE_SCOPE));
  return scopes.length === allowed.length && scopes.every((scope, i) => scope === allowed[i]);
}

function enrollmentSnapshot(snapshot: ProtectedGraphSnapshot, owner: string, origin: string, noncePrefix: string, at: number) {
  if (snapshot.audience !== origin) throw Error("Wrong delegation audience");
  const grants: SquadAgentGrant[] = [];
  const active = new Map<string, string>();
  const cancelled = new Set<string>();
  const key = (principal: string, id: string) => principal + ":" + id;
  let ownerRows = 0;
  for (const row of snapshot.rows) {
    if (!exact(row, "kind,record")) throw Error("Invalid delegation row");
    if (row.kind === "revocation") {
      const parsed = parseAgentRevocation(row.record);
      if (!parsed.ok) throw Error("Invalid revocation");
      const { principal, delegationId, issuedAt } = parsed.value.revocation;
      if (principal === owner) ownerRows++;
      if (issuedAt <= at) cancelled.add(key(principal, delegationId));
      continue;
    }
    const parsed = row.kind === "delegation" && parseAgentDelegation(row.record);
    if (!parsed || !parsed.ok) throw Error("Invalid delegation");
    const { id, delegation } = parsed.value;
    if (delegation.principal === owner) ownerRows++;
    if (delegation.expiresAt > at) active.set(key(delegation.principal, id), delegation.principal);
    if (delegation.principal !== owner || delegation.audience !== origin || !delegation.nonce.startsWith(noncePrefix) ||
        !validScopes(delegation.scopes)) continue;
    grants.push({ id, agent: delegation.agent, expiresAt: delegation.expiresAt,
      status: delegation.expiresAt > at ? "active" : "expired" });
  }
  let ownerReserved = 0, tenantReserved = 0;
  for (const [id, principal] of active) {
    if (cancelled.has(id)) continue;
    tenantReserved++;
    if (principal === owner) ownerReserved++;
  }
  // Every approval consumes one row now and reserves a second row for
  // revocation until the grant expires or is revoked.
  return {
    grants: grants.map(grant => cancelled.has(key(owner, grant.id)) ? { ...grant, status: "revoked" as const } : grant),
    canApprove: ownerRows + ownerReserved + 2 <= MAX_OWNER_DELEGATION_ROWS &&
      snapshot.rows.length + tenantReserved + 2 <= MAX_PROTECTED_GRAPH_ROWS,
    canRevoke: snapshot.rows.length < MAX_PROTECTED_GRAPH_ROWS,
  };
}

export function createSquadAgentEnrollmentService(input: {
  origin: string;
  forum: string;
  config: ForumAuthorityConfig;
  journal: Journal;
  authenticate: Authenticator;
  read: ForumReader;
  clock?: () => number;
}) {
  const { authenticate, config, forum: forumId, journal, read } = input;
  const origin = new URL(input.origin);
  const noncePrefix = squadAgentNoncePrefix(forumId);
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const reply = (status: number, body: object) => Response.json(body, { status, headers: {
    "Cache-Control": "private, no-store", Vary: "Cookie, Origin", "X-Content-Type-Options": "nosniff",
  } });
  async function readEnrollment(key: string, signal: AbortSignal) {
    const authority = getProductionForumAuthority(config, clock);
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      const at = clock();
      try {
        const snapshot = await read(at, signal);
        const verified = await authority.refresh(snapshot, at);
        signal.throwIfAborted();
        if (clock() > at) continue;
        if (clock() !== at || !verified.ok || roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot, authority.graph, at))
          return reply(503, { error: "authority-unavailable" });
        const owner = authority.graph.ownerOf(forumId, at);
        if (!owner || authority.graph.principalForKey(key, at) !== owner)
          return reply(403, { error: "owner-required" });
        const current = await journal.read(at, signal);
        signal.throwIfAborted();
        if (clock() > at) continue;
        if (clock() !== at) break;
        return { at, authority, owner, current };
      } catch (error) {
        if (error instanceof StatementSourceConflict && clock() > at) continue;
        throw error;
      }
    }
    return reply(503, { error: "authority-unavailable" });
  }

  return async (request: Request): Promise<Response> => {
    if (!isForumObjectId(forumId, "forum")) return reply(404, { error: "squad" });
    if (request.method !== "POST" || request.headers.has("authorization") || !matchesBrowserOrigin(request, origin) ||
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return reply(403, { error: "origin-or-type" });
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)]);
    let body: unknown;
    try { body = uniqueJson(await readBoundedIdentityText(new Response(request.body), 4_096, signal)); }
    catch { return reply(400, { error: "request" }); }
    if (!exact(body, "action,forum") && !exact(body, "action,forum,record"))
      return reply(400, { error: "request" });
    if (body.forum !== forumId) return reply(404, { error: "squad" });
    const list = body.action === "list" && !("record" in body);
    const change = (body.action === "approve" || body.action === "revoke") && "record" in body;
    if (!list && !change) return reply(400, { error: "request" });
    try {
      const session = await authenticate(request);
      if (!session) return reply(403, { error: "owner-required" });
      const enrollment = await readEnrollment(session.key, signal);
      if (enrollment instanceof Response) return enrollment;
      const { at, authority, owner, current } = enrollment;
      const { grants, canApprove, canRevoke } = enrollmentSnapshot(current.snapshot, owner, origin.origin, noncePrefix, at);
      const guard = () => { signal.throwIfAborted(); if (clock() !== at) throw new StatementSourceConflict(); };
      guard();
      if (list) return reply(200, { owner, evaluatedAt: at, noncePrefix, grants });
      if (body.action === "approve") {
        const signed = parseAgentDelegation(body.record);
        if (!signed.ok) return reply(400, { error: "delegation" });
        const { delegation, bytes, id } = signed.value;
        if (delegation.principal !== owner || delegation.agent === owner ||
            !authority.graph.checkForumSee(forumId, delegation.agent, at).allowed ||
            !authority.graph.checkPost(forumId, delegation.agent, at).allowed || delegation.audience !== origin.origin ||
            !delegation.nonce.startsWith(noncePrefix) ||
            !validScopes(delegation.scopes) ||
            !verifyForumKeySignature(session.key, delegation.sig, bytes)) return reply(403, { error: "delegation" });
        if (grants.some(row => row.id === id)) return reply(200, { id });
        if (delegation.issuedAt > at || at - delegation.issuedAt > 60 || delegation.expiresAt - delegation.issuedAt > SQUAD_AGENT_GRANT_SECONDS ||
            grants.some(row => row.agent === delegation.agent && row.status === "active")) return reply(409, { error: "delegation" });
        if (!canApprove) return reply(429, { error: "enrollment-capacity" });
        return await journal.append(current.fence, [{ kind: "delegation", record: delegation }], guard, signal)
          ? reply(200, { id }) : reply(409, { error: "changed" });
      }
      const signed = parseAgentRevocation(body.record);
      if (!signed.ok) return reply(400, { error: "revocation" });
      const { revocation, bytes } = signed.value;
      const grant = grants.find(row => row.id === revocation.delegationId);
      if (!grant || revocation.principal !== owner ||
          !verifyForumKeySignature(session.key, revocation.sig, bytes)) return reply(403, { error: "revocation" });
      if (grant.status === "revoked") return reply(200, { id: grant.id });
      if (revocation.issuedAt > at || at - revocation.issuedAt > 60) return reply(409, { error: "revocation" });
      if (!canRevoke) return reply(429, { error: "enrollment-capacity" });
      return await journal.append(current.fence, [{ kind: "revocation", record: revocation }], guard, signal)
        ? reply(200, { id: grant.id }) : reply(409, { error: "changed" });
    } catch (error) {
      return error instanceof StatementSourceConflict ? reply(409, { error: "changed" }) : reply(503, { error: "enrollment-unavailable" });
    }
  };
}

export function configuredSquadAgentEnrollment(input: Omit<Parameters<typeof createSquadAgentEnrollmentService>[0], "journal">) {
  const config = agentSessionConfig(process.env);
  if (!config) return null;
  return createSquadAgentEnrollmentService({
    ...input, journal: createAclGraphSource(config.source, "delegations", undefined, input.clock),
  });
}
