import { matchesRequestOrigin } from "./request-origin";
import { roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import { getProductionForumAuthority, type ForumAuthorityConfig, type ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import {
  parseVisorCompanionResolveRequest,
  resolveVisorCompanionSquad,
  visorCompanionEvaluatedAtWithinSkew,
  type VisorCompanionSetStore,
} from "./visor-companion-squad";

export function createVisorCompanionSquadService(input: {
  forum: string;
  origin: string;
  config: ForumAuthorityConfig;
  tenant: string;
  store: VisorCompanionSetStore;
  authenticateAgent: (request: Request) => Promise<{ principal: string; agent: string; delegationId: string; scopes: readonly string[] } | null>;
  read(at: number, signal: AbortSignal): Promise<ForumAuthoritySnapshot>;
  clock?: () => number;
}) {
  const origin = new URL(input.origin);
  if (origin.origin !== input.origin || origin.protocol !== "https:") throw Error("HTTPS origin required");
  const config = structuredClone(input.config);
  const { authenticateAgent, read, store, tenant, forum } = input;
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const reply = (status: number, body: unknown) => Response.json(body, { status, headers: {
    "Cache-Control": "no-store", Vary: "Cookie, Authorization, Origin", "X-Content-Type-Options": "nosniff" } });
  return async (request: Request): Promise<Response> => {
    try {
      const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (request.method !== "POST" || contentType !== "application/json" || !matchesRequestOrigin(request, origin)) {
        return reply(403, { error: "origin-or-type" });
      }
      if (!request.body) return reply(400, { error: "request" });
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      const abort = () => { void reader.cancel().catch(() => {}); };
      const bodySignal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)]);
      bodySignal.addEventListener("abort", abort, { once: true });
      try {
        while (true) {
          bodySignal.throwIfAborted();
          const part = await reader.read();
          bodySignal.throwIfAborted();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 8192) { abort(); return reply(413, { error: "request-size" }); }
          chunks.push(part.value);
        }
      } catch (error) {
        if (bodySignal.reason?.name === "TimeoutError") return reply(408, { error: "request-timeout" });
        throw error;
      } finally { bodySignal.removeEventListener("abort", abort); reader.releaseLock(); }
      let body: unknown;
      try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { return reply(400, { error: "request" }); }
      const parsed = parseVisorCompanionResolveRequest(body);
      if (!parsed) return reply(400, { error: "request" });
      const agent = await authenticateAgent(request);
      if (!agent) return reply(403, { error: "authentication" });
      const squad = { forumId: forum, owner: agent.principal, label: "Squad" };
      const evaluatedAt = clock();
      if (!visorCompanionEvaluatedAtWithinSkew(parsed.evaluatedAt, evaluatedAt)) return reply(409, { error: "scope-or-time" });
      request.signal.throwIfAborted();
      const snapshot = structuredClone(await read(evaluatedAt, request.signal));
      if (!snapshot || !Array.isArray(snapshot.rows) || snapshot.rows.length > 1024 ||
          !snapshot.history || !Number.isSafeInteger(snapshot.completeThrough)) return reply(503, { error: "authority-unavailable" });
      const authority = getProductionForumAuthority(config, clock);
      const verified = await authority.refresh(snapshot, evaluatedAt);
      if (!verified.ok || roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot, authority.graph, evaluatedAt)) {
        return reply(503, { error: "authority-unavailable" });
      }
      if (authority.graph.ownerOf(forum, evaluatedAt) !== agent.principal ||
          !authority.graph.checkForumSee(forum, agent.agent, evaluatedAt).allowed) {
        return reply(403, { error: "authentication" });
      }
      const result = await resolveVisorCompanionSquad({
        squad, origin: origin.origin, authority: config, tenant, ownerPrincipal: agent.principal, evaluatedAt,
        request: parsed, snapshot, store, clock,
        authorizeWrite: async () => {
          request.signal.throwIfAborted();
          const current = await authenticateAgent(request);
          return current?.principal === agent.principal && current.agent === agent.agent &&
            current.delegationId === agent.delegationId;
        },
      });
      if (!result.ok) {
        const status = result.reason === "scope-or-time" ? 409
          : result.reason === "stale-generation" ? 409
          : result.reason === "authority" ? 503
          : 403;
        return reply(status, { error: result.reason });
      }
      const encoded = JSON.stringify(result.body);
      if (new TextEncoder().encode(encoded).byteLength > 65536) return reply(507, { error: "capacity" });
      return new Response(encoded, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store",
        Vary: "Cookie, Authorization, Origin", "X-Content-Type-Options": "nosniff" } });
    } catch { return reply(503, { error: "visor-companion-unavailable" }); }
  };
}