import { isForumObjectId } from "@/lib/identity/forum-check";
import { serveSquadProject, serveVisorCompanion, serveVisorSquadRoster } from "@/lib/squad-project-runtime";
import { withConfiguredTerminalHandler } from "@/lib/identity/terminal-configured-route";
import { getSquadForumServer } from "@/lib/squad-forum-server";
import { configuredSquadAgentEnrollment } from "@/lib/squad-agent-enrollment-service";
import { createSquadContributorAdmission } from "@/lib/squad-contributor-admission";
import { handleForumRotation } from "@/lib/squad-forum-authority-resign";
import { createSquadForumHandler } from "@/lib/squad-forum-create";
import { readSeaRequestSessionResult } from "@/lib/identity/sea-request-session";
import { squadForumClientConfig } from "@/lib/squad-forum-client-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const deny = (status: number) => Response.json({ error: "squad-forum-unavailable" }, { status, headers: { "Cache-Control": "no-store" } });

async function nativeGET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await context.params;
    if (path.length === 1 && path[0] === "client-config") {
      const session = await readSeaRequestSessionResult(request);
      if (!session.ok) return deny(session.reason === "unavailable" ? 503 : 401);
      const server = getSquadForumServer();
      if (!server) return deny(503);
      const at = Math.floor(Date.now() / 1000);
      const forum = new URL(request.url).searchParams.get("forum");
      if (forum !== null && !isForumObjectId(forum, "forum")) return deny(404);
      const resolution = await server.services.squadForSessionKey(session.session.currentKey, at, forum ?? undefined);
      if (resolution.status !== "ready" && resolution.status !== "create") {
        return deny(resolution.status === "unauthorized" ? 403 : 503);
      }
      return Response.json({
        config: {
          ...squadForumClientConfig(server.origin, resolution.squad, server.config),
          ...(server.meetingTenant ? { meetingTenant: server.meetingTenant } : {}),
        },
      }, { status: 200, headers: { "Cache-Control": "no-store" } });
    }
    if (path.length === 2 && path[1] === "visor-roster") {
      const server = getSquadForumServer();
      return server ? await serveVisorSquadRoster(request, path[0], server) : deny(503);
    }
    return deny(404);
  } catch {
    return deny(503);
  }
}

async function nativePOST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await context.params;
    const server = getSquadForumServer();
    if (!server) return deny(503);
    if (path.length === 2 && path[1] === "project") return await serveSquadProject(request, path[0], server);
    if (path.length === 2 && path[1] === "visor-companion") return await serveVisorCompanion(request, path[0], server);
    if (path.length === 2 && path[1] === "contributors") {
      return await createSquadContributorAdmission({
        forum: path[0], config: server.config, origin: server.origin,
        authenticate: server.services.authenticate, source: server.statements,
      })(request);
    }
    if (path.length === 2 && path[1] === "enrollment") {
      const enrollment = configuredSquadAgentEnrollment({
        forum: path[0], config: server.config, origin: server.origin,
        authenticate: server.services.authenticate, read: server.source.read,
      });
      return enrollment ? await enrollment(request) : deny(503);
    }
    if (path.length === 1 && path[0] === "rotation") {
      return handleForumRotation(request, {
        source: server.statements, authenticate: server.services.authenticate, origin: server.origin,
      });
    }
    if (path.length === 1 && path[0] === "create") {
      return createSquadForumHandler(server.services.authenticate, server.statements)(request);
    }
    if (path.length === 1 && path[0] === "statement") return server.services.statements(request);
    if (path.length === 1 && path[0] === "room") return server.services.rooms(request);
    if (path.length === 1 && path[0] === "meeting") return server.services.meeting?.(request) ?? deny(404);
    if (path.length === 1 && path[0] === "authority") return server.services.authority(request);
    return deny(404);
  } catch {
    return deny(503);
  }
}

export const GET = withConfiguredTerminalHandler(nativeGET);
export const POST = withConfiguredTerminalHandler(nativePOST);