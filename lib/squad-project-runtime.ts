import { serviceSecret } from "./service-secret";
import { squadAgentNoncePrefix } from "./squad-agent-scope";
import { authenticateAgentRequest } from "./identity/site-agent-session-server";
import { isForumObjectId } from "./identity/forum-check";
import { matchesBrowserOrigin, matchesRequestOrigin } from "./request-origin";
import { createSpanopticonRecordStore } from "./spanopticon-record-store-server";
import type { SquadForumServer } from "./squad-forum-server";
import { createSquadProjectService, readSquadProjectAuthority } from "./squad-project-service";
import { createSquadProjectStore } from "./squad-project";
import { createSquadPlaneForum } from "./squad-plane-forum";
import { createRecordVisorCompanionSetStore } from "./visor-companion-set-store";
import { createVisorCompanionSquadService } from "./visor-companion-squad-service";
import { VISOR_COMPANION_AGENT_SCOPE } from "./visor-companion-squad";
import { createVisorSquadRosterHandler } from "./visor-squad-roster-server";
import { readSeaRequestSessionResult } from "./identity/sea-request-session";
import { SQUAD_AGENT_SCOPE } from "./squad-agent-enrollment";

const refuse = (status: number) => Response.json({ error: "project-unavailable" }, {
  status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Origin, Authorization" },
});

type ForumRuntime = Pick<SquadForumServer, "origin" | "config" | "source"> & Partial<Pick<SquadForumServer, "statements">> &
  { services: Pick<SquadForumServer["services"], "authenticate"> };
type Environment = Readonly<Record<string, string | undefined>>;

export function recordBinding(env: Environment) {
  const origin = env.S3RCH_IDENTITY_REPLAY_ORIGIN;
  const tenant = env.S3RCH_IDENTITY_REPLAY_TENANT_ID;
  let apiKey: string | undefined;
  try {
    apiKey = serviceSecret(env, "S3RCH_SQUAD_ROSTER_CREDENTIAL") ?? serviceSecret(env, "S3RCH_SERVICE_CREDENTIAL");
  } catch {
    return null;
  }
  return origin && tenant && apiKey && tenant === env.S3RCH_STATEMENT_SOURCE_TENANT_ID
    ? { origin, tenant, apiKey } : null;
}

async function verifiedSquad(request: Request, forum: string, server: ForumRuntime, clock: () => number) {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  const authority = await readSquadProjectAuthority(server.config, server.source.read, clock, signal);
  if (!authority || clock() !== authority.at) return undefined;
  const owner = authority.graph.ownerOf(forum, authority.at);
  return owner ? { forumId: forum, owner, label: "Squad" } : null;
}

export async function serveVisorCompanion(request: Request, forum: string, server: ForumRuntime,
  env: Environment = process.env, clock = () => Math.floor(Date.now() / 1000), transport: typeof fetch = fetch) {
  if (!isForumObjectId(forum, "forum")) return refuse(404);
  if (!matchesRequestOrigin(request, new URL(server.origin))) return refuse(403);
  const noncePrefix = squadAgentNoncePrefix(forum);
  const authenticateAgent = (candidate: Request) =>
    authenticateAgentRequest(candidate, [VISOR_COMPANION_AGENT_SCOPE], env, transport, clock, noncePrefix);
  const binding = recordBinding(env);
  if (!binding) return refuse(503);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  const recordTransport: typeof fetch = (url, init) => transport(url, {
    ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
  });
  return createVisorCompanionSquadService({
    forum, origin: server.origin, config: server.config, tenant: binding.tenant,
    store: createRecordVisorCompanionSetStore(createSpanopticonRecordStore(binding, recordTransport), forum),
    authenticateAgent, read: server.source.read, clock,
  })(request);
}

export async function serveVisorSquadRoster(request: Request, forum: string, server: ForumRuntime,
  env: Environment = process.env, transport: typeof fetch = fetch) {
  const binding = recordBinding(env);
  if (!binding) return refuse(503);
  const response = await createVisorSquadRosterHandler({
    forum, origin: server.origin, config: server.config, readAuthority: server.source.read,
    async authenticate(candidate) {
      const result = await readSeaRequestSessionResult(candidate, env);
      return result.ok ? { key: result.session.currentKey } : null;
    },
    readRoster(owner, signal) {
      const recordTransport: typeof fetch = (url, init) => transport(url, {
        ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      });
      return createRecordVisorCompanionSetStore(createSpanopticonRecordStore(binding, recordTransport), forum)
        .readRoster(binding.tenant, owner);
    },
  })(request);
  if (response.ok && serviceSecret(env, "S3RCH_SQUAD_ROSTER_CREDENTIAL") !== undefined) {
    response.headers.set("X-S3RCH-Roster-Binding", "dedicated");
  }
  return response;
}

export async function serveSquadProject(request: Request, forum: string, server: ForumRuntime,
  env: Readonly<Record<string, string | undefined>> = process.env,
  clock = () => Math.floor(Date.now() / 1000), transport: typeof fetch = fetch) {
  if (!isForumObjectId(forum, "forum")) return refuse(404);
  const site = new URL(server.origin);
  const hasBrowserOrigin = request.headers.has("origin");
  if (hasBrowserOrigin ? !matchesBrowserOrigin(request, site) : !matchesRequestOrigin(request, site)) return refuse(403);
  const noncePrefix = squadAgentNoncePrefix(forum);
  const authenticateAgent = (candidate: Request, scopes: readonly string[] = [SQUAD_AGENT_SCOPE]) =>
    authenticateAgentRequest(candidate, scopes, env, transport, clock, noncePrefix);
  if (!await server.services.authenticate(request) && !await authenticateAgent(request)) return refuse(403);

  const binding = recordBinding(env);
  if (!binding) return refuse(503);
  const squad = await verifiedSquad(request, forum, server, clock);
  if (squad === undefined) return refuse(503);
  if (!squad) return refuse(404);

  const records = createSpanopticonRecordStore(binding, transport);
  const dispatch = createSquadPlaneForum({
    siteOrigin: server.origin, squad, plane: { origin: binding.origin, tenant: binding.tenant },
    config: server.config, authenticate: server.services.authenticate, read: server.source.read,
    clock, fetch: transport,
  });
  return createSquadProjectService({
    origin: server.origin, squad, config: server.config, dispatch,
    authorizeManagedArtifact: server.statements?.authorizeManagedArtifact,
    store: createSquadProjectStore(records, binding.tenant, forum),
    authenticate: server.services.authenticate, authenticateAgent, read: server.source.read, clock,
  })(request);
}
