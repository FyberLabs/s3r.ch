import { serviceSecret } from "./service-secret";
import { createHash } from "node:crypto";
import { roomAuthorityDiagnosticsBlock, roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import { configuredAclStatementSource, StatementSourceConflict } from "./acl-statement-source-server";
import type { BotStatementSource } from "./forum-bot-statement-admission";
import { configuredIdentityReplay, type IdentityReplay } from "./identity/spanopticon-replay-server";
import { getIdentitySecret } from "./identity/secret";
import { resolveSiteOrigin } from "./site-origin";
import { configuredForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority-runtime";
import { getProductionForumAuthority, type ForumAuthorityGraph, type ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { createBotStatementAdmission } from "./forum-bot-statement-admission";
import { createForumAuthorityService } from "./forum-authority-service";
import { createIdentityTokenVerifier } from "./identity/sea-session-verifier";
import { readSeaSessionCookie } from "./identity/sea-session-http";
import { identitySessionNamespace } from "./identity/replay-namespace";
import { createRoomMeetingSignaling } from "./room-meeting-signaling-server";
import { adoptRegistryCell, sealRegistryCell } from "./runtime-registry";
import { selectSquadForum, squadForForum, squadForumIds, type SquadForumSessionResolution } from "./squad-forum-client-squad";
import type { LiveSquadSpec } from "./squad-view";

let squadIdentityDigest: string | null = null;
let credentialDigest: string | null = null;
let squadServer: SquadForumServer | null = null;

type GrantKeyLookup =
  | { status: "ready"; key: string }
  | { status: "unavailable" | "unauthorized" | "missing" };

export type SquadForumServer = Readonly<{
  backend: "acl";
  origin: string;
  config: typeof FORUM_AUTHORITY_CONFIG;
  source: { read(at: number, signal: AbortSignal, now?: () => number): Promise<ForumAuthoritySnapshot> };
  statements: BotStatementSource;
  services: Readonly<{
    authenticate(request: Request): Promise<{ key: string } | null>;
    sessionPrincipalForKey(key: string, at: number): Promise<string | null | undefined>;
    configuredPrincipals(principals: readonly string[], at: number): Promise<Set<string> | null>;
    squadForSessionKey(key: string, at: number, forum?: string): Promise<SquadForumSessionResolution>;
    grantKeyForReader(readerKey: string, owner: string, issuedAt: number, at: number): Promise<GrantKeyLookup>;
    authority: ReturnType<typeof createForumAuthorityService>;
    statements: ReturnType<typeof createBotStatementAdmission>;
    rooms: ReturnType<typeof createBotStatementAdmission>;
    meeting?: ReturnType<typeof createRoomMeetingSignaling>;
  }>;
  meeting?: ReturnType<typeof createRoomMeetingSignaling>;
  meetingTenant?: string;
}>;

export function createSquadForumServer(
  origin: string,
  statements: BotStatementSource,
  replay: IdentityReplay | undefined,
  clock = () => Math.floor(Date.now() / 1000),
  identitySecret = getIdentitySecret({ S3RCH_SESSION_SIGNING_KEY_FILE: process.env.S3RCH_SESSION_SIGNING_KEY_FILE, NODE_ENV: "production" }),
  tenant = process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID,
): SquadForumServer {
  if (!statements) throw Error("ACL statement source is required");
  if (!replay) throw Error("Squad forum requires configured identity replay");
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== "https:") throw Error("Canonical HTTPS origin required");
  const source = {
    read: async (at: number, signal: AbortSignal, now?: () => number) =>
      (await statements.read(at, signal, now)).snapshot,
  };
  type SessionAuthority = {
    graph: ForumAuthorityGraph;
    forumIds: readonly string[];
    squadsByPrincipal: Map<string, LiveSquadSpec | null>;
  };
  let sessionRefresh: { at: number; result: Promise<SessionAuthority | null> } | undefined;
  let refreshingSessionAuthority = false;

  async function refreshSessionAuthority(at: number): Promise<SessionAuthority | null> {
    const snapshot = await source.read(at, AbortSignal.timeout(2000), clock);
    const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
    const refreshed = await authority.refresh(snapshot, at);
    return refreshed.ok
      ? { graph: authority.graph, forumIds: squadForumIds(snapshot.rows), squadsByPrincipal: new Map() }
      : null;
  }

  async function sessionAuthorityAt(at: number): Promise<SessionAuthority | null> {
    if (clock() !== at) return null;
    if (sessionRefresh?.at !== at) {
      // The shared server allows one refresh at a time and one attempt per second.
      // Failures stay cached for the current second so retries cannot amplify load.
      if (refreshingSessionAuthority) return null;
      refreshingSessionAuthority = true;
      const result = refreshSessionAuthority(at)
        .catch(() => null)
        .finally(() => { refreshingSessionAuthority = false; });
      sessionRefresh = { at, result };
    }
    const authority = await sessionRefresh.result;
    return clock() === at ? authority : null;
  }

  async function sessionPrincipalForKey(key: string, at: number): Promise<string | null | undefined> {
    if (origin === "https://test.s3r.ch") {
      if (clock() !== at) return undefined;
      return statements.resolveOwnerChain?.(key, at);
    }
    const authority = await sessionAuthorityAt(at);
    return clock() === at ? authority?.graph.principalForKey(key, at) : undefined;
  }

  async function configuredPrincipals(principals: readonly string[], at: number): Promise<Set<string> | null> {
    const authority = await sessionAuthorityAt(at);
    if (!authority) return null;
    const { graph } = authority;
    const enrolled = principals.filter(principal => {
      const key = graph.writerKey(principal, at, at);
      return key !== null && graph.principalForKey(key, at) === principal;
    });
    return clock() === at ? new Set(enrolled) : null;
  }

  async function grantKeyForReader(readerKey: string, owner: string, issuedAt: number, at: number): Promise<GrantKeyLookup> {
    const authority = await sessionAuthorityAt(at);
    if (!authority || clock() !== at) return { status: "unavailable" };
    const { graph } = authority;
    if (!graph.principalForKey(readerKey, at)) return { status: "unauthorized" };
    const key = graph.writerKey(owner, issuedAt, at);
    return key ? { status: "ready", key } : { status: "missing" };
  }

  async function squadForSessionKey(key: string, at: number, forum?: string): Promise<SquadForumSessionResolution> {
    let authority = await sessionAuthorityAt(at);
    const now = clock();
    if (!authority && now > at) {
      at = now;
      authority = await sessionAuthorityAt(at);
    }
    if (!authority || clock() !== at) return { status: "unavailable" };
    const { graph, forumIds, squadsByPrincipal } = authority;
    const principal = graph.principalForKey(key, at);
    if (!principal) return { status: "unauthorized" };

    if (forum !== undefined) {
      const requested = forumIds.includes(forum) ? squadForForum(graph, forum, principal, at) : null;
      return requested ? { status: "ready", squad: requested } : { status: "unauthorized" };
    }
    let squad = squadsByPrincipal.get(principal);
    if (squad === undefined) {
      squad = selectSquadForum(graph, forumIds, principal, at);
      squadsByPrincipal.set(principal, squad);
    }
    if (clock() !== at) return { status: "unavailable" };
    return squad ? { status: "ready", squad } : { status: "create", squad: null };
  }
  const verifier = createIdentityTokenVerifier({ origin, secret: identitySecret, clock });
  const authenticate = async (request: Request) => {
    const token = readSeaSessionCookie(request);
    return token ? verifier.authenticate(token) : null;
  };
  const config = configuredForumAuthority();
  const common = { origin, config, clock, authenticate };
  const meeting = tenant
    ? createRoomMeetingSignaling({
      origin,
      tenant,
      async verify(token) {
        const proof = await verifier.claims(token, "s3rch-identity-session-v1", 300);
        return { ...proof, expiresAt: proof.expiresAt * 1000 };
      },
      lookupPrincipal: key => sessionPrincipalForKey(key, clock()),
      async authority(room, signal) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const at = clock();
          let snapshot;
          try { snapshot = await source.read(at, signal); }
          catch (error) {
            if (error instanceof StatementSourceConflict && clock() > at) continue;
            throw error;
          }
          const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
          const verified = await authority.refresh(snapshot, at);
          signal.throwIfAborted();
          if (clock() > at) continue;
          const { graph } = authority;
          if (clock() !== at || !verified.ok) break;
          if (roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot)) break;
          return {
            current: () => clock() === at && !signal.aborted,
            principal(key) {
              const principal = graph.principalForKey(key, at);
              return principal && graph.writerKey(principal, at, at) === key ? principal : null;
            },
            mayJoin(principal) {
              return graph.checkForumSee(room, principal, at).allowed;
            },
          };
        }
        throw Error("Meeting room authority unavailable");
      },
    })
    : undefined;
  const services = Object.freeze({
    authenticate, sessionPrincipalForKey, squadForSessionKey, grantKeyForReader, configuredPrincipals,
    ...(meeting ? { meeting } : {}),
    authority: createForumAuthorityService({ ...common, read: source.read }),
    statements: createBotStatementAdmission({ ...common, source: statements }),
    rooms: createBotStatementAdmission({ ...common, source: statements, objectKind: "room" }),
  });
  return Object.freeze({ backend: "acl", origin, config, source, statements, services,
    ...(meeting && tenant ? { meeting, meetingTenant: tenant } : {}) });
}

/** Shared across Next standalone bundles (lazy runtime wiring). */
const SQUAD_SERVER_REGISTRY = Symbol.for("s3rch.squadForumServer.runtime.v1");

type SquadServerRegistryCell = {
  get identityDigest(): string | null;
  get server(): SquadForumServer | null;
};

const registryCell: SquadServerRegistryCell = {
  get identityDigest() { return squadIdentityDigest; },
  get server() { return currentSquadServer(); },
};

function serverCellWellFormed(cell: unknown): cell is SquadServerRegistryCell {
  return typeof cell === "object" && cell !== null && "identityDigest" in cell && "server" in cell;
}

function squadServerCell(): SquadServerRegistryCell {
  const cell = adoptRegistryCell(
    SQUAD_SERVER_REGISTRY,
    registryCell,
    serverCellWellFormed,
    "Squad forum server registry was planted before startup",
  );
  if (!Object.isFrozen(cell)) sealRegistryCell(cell);
  return cell;
}

function squadRuntimeIdentityDigest(): string {
  const tuple = [
    process.env.S3RCH_SESSION_SIGNING_KEY_FILE,
    process.env.S3RCH_SITE_ORIGIN,
    process.env.S3RCH_IDENTITY_REPLAY_BACKEND,
    process.env.S3RCH_IDENTITY_REPLAY_ORIGIN,
    process.env.S3RCH_IDENTITY_REPLAY_TENANT_ID,
    process.env.S3RCH_SERVICE_CREDENTIAL_FILE,
    process.env.S3RCH_AUTHORITY_BACKEND,
    process.env.S3RCH_STATEMENT_SOURCE_ORIGIN,
    process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID,
    process.env.S3RCH_STATEMENT_SOURCE_SCOPE,
    process.env.S3RCH_FORUM_ACCEPTANCE_POLICY,
    process.env.S3RCH_STATEMENT_SOURCE_KEY_VAULT_URI,
    process.env.AZURE_CLIENT_ID,
  ];
  return createHash("sha256").update(JSON.stringify(tuple)).digest("hex");
}

/** Lazy squad forum runtime. Never enables a site-wide witness policy from deployment env. */
export function getSquadForumServer(): SquadForumServer | null {
  if (process.env.S3RCH_AUTHORITY_BACKEND !== "acl") return null;
  return squadServerCell().server;
}

// Every bundle uses the first registry owner's getter. A credential replacement
// rebuilds clients only within the tenant, authority and mount paths first bound.
function currentSquadServer(): SquadForumServer | null {
  const digest = squadRuntimeIdentityDigest();
  if (squadIdentityDigest !== null && squadIdentityDigest !== digest) return null;
  const credentials = createHash("sha256").update(JSON.stringify([
    serviceSecret(process.env, "S3RCH_SESSION_SIGNING_KEY"),
    serviceSecret(process.env, "S3RCH_SERVICE_CREDENTIAL"),
  ])).digest("hex");
  if (squadServer && credentials === credentialDigest) return squadServer;
  const origin = resolveSiteOrigin(process.env);
  if (!origin) return null;
  const statements = configuredAclStatementSource();
  if (!statements) return null;
  const replay = configuredIdentityReplay(identitySessionNamespace(origin));
  if (!replay) return null;
  if (process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID !== process.env.S3RCH_IDENTITY_REPLAY_TENANT_ID) {
    throw Error("Statement source and replay must use the same tenant");
  }
  const tenant = process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID;
  if (!tenant) throw Error("Squad forum tenant binding required");
  const server = createSquadForumServer(origin, statements, replay, undefined, undefined, tenant);
  squadIdentityDigest = digest;
  credentialDigest = credentials;
  squadServer = server;
  return squadServer;
}

export async function squadForumReady(
  site: { source: { read(at: number, signal: AbortSignal): Promise<ForumAuthoritySnapshot> } },
  signal: AbortSignal,
  clock = () => Math.floor(Date.now() / 1000),
) {
  const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    const at = clock();
    try {
      const snapshot = await site.source.read(at, signal);
      if (!snapshot.rows.length || snapshot.completeThrough < at) return false;
      const result = await authority.refresh(snapshot, at);
      signal.throwIfAborted();
      if (roomAuthorityDiagnosticsBlock(result.diagnostics, snapshot, authority.graph)) return false;
      if (clock() === at) return result.ok;
      if (!result.ok && result.reason !== "superseded" && result.reason !== "incomplete-authority") return false;
    } catch (error) {
      if (!(error instanceof StatementSourceConflict)) throw error;
    }
    if (clock() <= at) return false;
  }
  return false;
}
