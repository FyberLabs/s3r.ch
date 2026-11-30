import { createHash } from "node:crypto";
import { authenticateAgentRequest } from "./identity/site-agent-session-server";
import { getProductionForumAuthority } from "./identity/forum-authority-runtime";
import { isForumObjectId } from "./identity/forum-check";
import { matchesBrowserOrigin, matchesRequestOrigin } from "./request-origin";
import { roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import { createSpanopticonRecordStore } from "./spanopticon-record-store-server";
import type { SquadForumServer } from "./squad-forum-server";
import { createSquadProjectService } from "./squad-project-service";
import { createSquadProjectStore } from "./squad-project";

const refuse = (status: number) => Response.json({ error: "project-unavailable" }, {
  status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Origin, Authorization" },
});

export async function serveSquadProject(request: Request, forum: string, server: Pick<SquadForumServer, "origin" | "config" | "source"> &
    { services: Pick<SquadForumServer["services"], "authenticate"> },
  env: Readonly<Record<string, string | undefined>> = process.env,
  clock = () => Math.floor(Date.now() / 1000), transport: typeof fetch = fetch) {
  if (!isForumObjectId(forum, "forum")) return refuse(404);
  const site = new URL(server.origin);
  const hasBrowserOrigin = request.headers.has("origin");
  if (hasBrowserOrigin ? !matchesBrowserOrigin(request, site) : !matchesRequestOrigin(request, site)) return refuse(403);
  const noncePrefix = createHash("sha256").update(JSON.stringify(["s3rch-squad-enrollment-v1", forum])).digest("hex").slice(0, 32);
  const authenticateAgent = (candidate: Request) =>
    authenticateAgentRequest(candidate, ["forum:read"], env, transport, clock, noncePrefix);
  if (!await server.services.authenticate(request) && !await authenticateAgent(request)) return refuse(403);

  const origin = env.S3RCH_IDENTITY_REPLAY_ORIGIN;
  const tenant = env.S3RCH_IDENTITY_REPLAY_TENANT_ID;
  const apiKey = env.S3RCH_SERVICE_CREDENTIAL;
  if (!origin || !tenant || !apiKey || tenant !== env.S3RCH_STATEMENT_SOURCE_TENANT_ID) return refuse(503);

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  const at = clock();
  const snapshot = await server.source.read(at, signal);
  const authority = getProductionForumAuthority(server.config, clock);
  const verified = await authority.refresh(snapshot, at);
  if (!verified.ok || clock() !== at || roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot)) return refuse(503);
  const owner = authority.graph.ownerOf(forum, at);
  if (!owner) return refuse(404);

  const records = createSpanopticonRecordStore({ origin, tenant, apiKey }, transport);
  return createSquadProjectService({
    origin: server.origin, squad: { forumId: forum, owner, label: "Squad" }, config: server.config,
    store: createSquadProjectStore(records, tenant, forum),
    authenticate: server.services.authenticate, authenticateAgent, read: server.source.read, clock,
  })(request);
}
