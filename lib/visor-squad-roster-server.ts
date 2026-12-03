import { getProductionForumAuthority, type ForumAuthorityConfig, type ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { isForumObjectId } from "./identity/forum-check";
import { matchesRequestOrigin } from "./request-origin";
import { roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import type { VisorRosterMember } from "./visor-companion-squad";

export function createVisorSquadRosterHandler(input: {
  forum: string;
  origin: string;
  config: ForumAuthorityConfig;
  authenticate(request: Request): Promise<{ key: string } | null>;
  readAuthority(at: number, signal: AbortSignal): Promise<ForumAuthoritySnapshot>;
  readRoster(owner: string, signal: AbortSignal): Promise<readonly VisorRosterMember[]>;
  clock?: () => number;
}) {
  const { forum, config, authenticate, readAuthority, readRoster } = input;
  const origin = new URL(input.origin);
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const reply = (status: number, body: unknown) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Origin", "X-Content-Type-Options": "nosniff" },
  });
  const deny = (status: number) => reply(status, { error: "squad-roster-unavailable" });

  return async (request: Request) => {
    if (!isForumObjectId(forum, "forum")) return deny(404);
    const suppliedOrigin = request.headers.get("origin");
    if (request.method !== "GET" || request.headers.has("authorization") || !matchesRequestOrigin(request, origin) ||
        (suppliedOrigin !== null && suppliedOrigin !== origin.origin) ||
        request.headers.get("sec-fetch-site") === "cross-site") return deny(403);

    try {
      const session = await authenticate(request);
      if (!session) return deny(401);
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)]);
      const at = clock();
      const snapshot = await readAuthority(at, signal);
      const authority = getProductionForumAuthority(config, clock);
      const verified = await authority.refresh(snapshot, at);
      if (!verified.ok || roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot)) return deny(503);

      const owner = authority.graph.ownerOf(forum, at);
      const reader = authority.graph.principalForKey(session.key, at);
      if (!owner || !reader || !authority.graph.checkForumSee(forum, reader, at).allowed) return deny(403);
      const roster = await readRoster(owner, signal);
      signal.throwIfAborted();
      // The projection must use the same current authority cut as the reader check.
      if (clock() !== at) return deny(503);

      const members = roster
        .filter(member => authority.graph.checkForumSee(forum, member.principal, at).allowed)
        .map(({ principal, role }) => ({ principal, role }));
      return reply(200, { forum, members });
    } catch {
      return deny(503);
    }
  };
}
