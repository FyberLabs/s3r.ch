import { StatementSourceConflict } from "./acl-graph-source-server";
import type { BotStatementSource } from "./forum-bot-statement-admission";
import { FORUM_SNAPSHOT_ROW_CAP, FORUM_SNAPSHOT_RESPONSE_BYTE_CAP,
  forumOwnerQuotaExceeded, forumSnapshotResponseBytes } from "./forum-statement-owner-quota";
import { readBoundedIdentityText } from "./identity/bounded-json";
import { getProductionForumAuthority, getRuntimeForumOwnerChainFloorStore,
  type ForumAuthorityConfig, type ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { parseForumAuthority } from "./identity/forum-authority-records";
import { isForumObjectId, isSeaPubkey } from "./identity/forum-check";
import { forumRowEdgeContext, verifyForumAuthorityRowAtEdge } from "./identity/forum-edge-verify";
import { readForumOwnerChainFloor, type ForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { uniqueJson } from "./identity/forum-witness-json";
import { matchesBrowserOrigin } from "./request-origin";
import { roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import { SQUAD_CONTRIBUTOR_GRANT_SECONDS } from "./squad-contributor-grant";

const exact = (value: unknown, keys: string): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).sort((left, right) => left.localeCompare(right, "en")).join() === keys;

export function createSquadContributorAdmission({
  forum, origin, config, source, authenticate, clock = () => Math.floor(Date.now() / 1000), floorStore,
}: {
  forum: string;
  origin: string;
  config: ForumAuthorityConfig;
  source: BotStatementSource;
  authenticate: (request: Request) => Promise<{ key: string } | null>;
  clock?: () => number;
  floorStore?: ForumOwnerChainFloorStore;
}) {
  const site = new URL(origin);
  const reply = (status: number, body: { error: string } | { admission: "admitted" | "existing" }) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Origin" },
  });
  return async (request: Request) => {
    if (!isForumObjectId(forum, "forum")) return reply(404, { error: "squad" });
    if (request.method !== "POST" || request.headers.has("authorization") || !matchesBrowserOrigin(request, site) ||
        request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return reply(403, { error: "origin-or-type" });
    }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
    let body: unknown;
    try { body = uniqueJson(await readBoundedIdentityText(new Response(request.body), 4096, signal)); }
    catch { return reply(400, { error: "request" }); }
    if (!exact(body, "contributor,forum,rows") || body.forum !== forum ||
        typeof body.contributor !== "string" || !isSeaPubkey(body.contributor) ||
        !Array.isArray(body.rows) || body.rows.length !== 2) return reply(400, { error: "request" });

    try {
      const session = await authenticate(request);
      if (!session) return reply(403, { error: "owner-required" });
      const at = clock();
      const { snapshot, fence } = await source.read(at, signal);
      const authority = getProductionForumAuthority(config, clock);
      const verified = await authority.refresh(snapshot, at);
      if (!verified.ok || roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot, authority.graph, at)) {
        return reply(503, { error: "authority-unavailable" });
      }
      const owner = authority.graph.ownerOf(forum, at);
      if (!owner || authority.graph.principalForKey(session.key, at) !== owner ||
          authority.graph.writerKey(owner, at, at) !== session.key || body.contributor === owner ||
          !authority.graph.checkForumSee(forum, owner, at).allowed ||
          !authority.graph.checkPost(forum, owner, at).allowed) return reply(403, { error: "owner-required" });

      if (!snapshot.history.accounts.some(account => account.principal === body.contributor)) {
        return reply(403, { error: "contributor-identity" });
      }

      const guard = () => {
        signal.throwIfAborted();
        if (clock() !== at) throw new StatementSourceConflict();
      };
      guard();
      const edge = forumRowEdgeContext(snapshot, owner, at, session.key,
        await readForumOwnerChainFloor(floorStore ?? getRuntimeForumOwnerChainFloorStore(), owner));
      const additions: ForumAuthoritySnapshot["rows"][number][] = [];
      for (const [index, kind] of (["see", "post"] as const).entries()) {
        const row: unknown = body.rows[index];
        if (!exact(row, "kind,record,soul") || row.kind !== kind ||
            !exact(row.record, "accessor,from,hamState,issuedAt,object,owner,sig,stated,until")) {
          return reply(400, { error: "grant" });
        }
        const parsed = parseForumAuthority(kind, row.record);
        if (!parsed || (parsed.kind !== "see" && parsed.kind !== "post") || parsed.soul !== row.soul ||
            parsed.row.owner !== owner || parsed.row.object !== forum || parsed.row.accessor !== body.contributor ||
            parsed.row.stated !== 1 || parsed.row.issuedAt > at || parsed.row.issuedAt < at - 60 ||
            parsed.row.from !== parsed.row.issuedAt || parsed.row.hamState !== parsed.row.issuedAt ||
            parsed.row.until !== parsed.row.issuedAt + SQUAD_CONTRIBUTOR_GRANT_SECONDS ||
            !verifyForumAuthorityRowAtEdge(kind, row.record, edge)) return reply(403, { error: "grant" });
        additions.push({ kind, soul: parsed.soul, record: row.record });
      }
      guard();

      // Preserve existing access, including grants established by other owner operations.
      if (authority.graph.checkForumSee(forum, body.contributor, at).allowed &&
          authority.graph.checkPost(forum, body.contributor, at).allowed) return reply(200, { admission: "existing" });
      const next = { ...snapshot, rows: [...snapshot.rows, ...additions] };
      if (next.rows.length > FORUM_SNAPSHOT_ROW_CAP ||
          forumSnapshotResponseBytes(forum, owner, at, next) > FORUM_SNAPSHOT_RESPONSE_BYTE_CAP ||
          forumOwnerQuotaExceeded(next, owner, snapshot.history.accounts.length)) return reply(429, { error: "capacity" });

      const updated = await authority.refresh(next, at);
      if (!updated.ok || roomAuthorityReadDiagnosticsBlock(updated.diagnostics, next, authority.graph, at) ||
          !authority.graph.checkForumSee(forum, body.contributor, at).allowed ||
          !authority.graph.checkPost(forum, body.contributor, at).allowed) return reply(409, { error: "grant-changed" });
      guard();
      return await source.append(fence, additions, guard, signal) ? reply(200, { admission: "admitted" }) : reply(409, { error: "grant-changed" });
    } catch (error) {
      return error instanceof StatementSourceConflict ? reply(409, { error: "grant-changed" }) : reply(503, { error: "authority-unavailable" });
    }
  };
}
