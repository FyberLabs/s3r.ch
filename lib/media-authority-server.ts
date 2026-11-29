import { objectPrincipal } from "./identity/forum-authority-records";
import { mediaRegistration } from "./media-registration-store";
import type { UnverifiedObjectRecord } from "./identity/forum-object-record";
import { type ForumAuthorityConfig, type ForumAuthorityHandle, type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { getProductionForumAuthority } from "./identity/forum-authority-runtime";
/** Only a deployment-provisioned complete primary source may implement read.
 * This adapter never treats a caller snapshot or Gun peers as complete history. */
export function createMediaAuthority(input: {
  config: ForumAuthorityConfig;
  authenticate(request: Request): Promise<{ key: string } | null>;
  read(at: number, signal: AbortSignal): Promise<ForumAuthoritySnapshot>;
  registration?(object: string, signal: AbortSignal): Promise<UnverifiedObjectRecord | null>;
  clock?: () => number;
  forumAuthority?: (config: ForumAuthorityConfig, clock: () => number) => ForumAuthorityHandle;
}) {
  const config = structuredClone(input.config), clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const authorityFor = input.forumAuthority ?? getProductionForumAuthority;
  return async (request: Request, object: string, action: "read" | "write" | "register", signal: AbortSignal, candidate?: UnverifiedObjectRecord): Promise<boolean> => {
    signal.throwIfAborted();
    // This authority is browser-only. Bearer requests must use an explicitly
    // scoped agent consumer, never fall back to an ambient owner cookie.
    if (request.headers.has("authorization")) return false;
    const at = clock(), session = await input.authenticate(request);
    signal.throwIfAborted();
    if (clock() !== at || !session) return false;
    const source = structuredClone(await input.read(at, signal));
    const registration = candidate ?? (action === "register" ? null : await input.registration?.(object, signal));
    if (candidate && action !== "write") return false;
    const parsed = registration ? mediaRegistration(registration) : null;
    if (registration && (!parsed || parsed.object !== object)) return false;
    const snapshot = parsed ? { ...source, rows: [...source.rows, { kind: "object" as const, soul: object, record: parsed }] } : source;
    if (!Array.isArray(snapshot.rows) || snapshot.rows.length > 1024 || JSON.stringify(snapshot).length > 4 * 1024 * 1024) return false;
    const authority = authorityFor(config, clock);
    const result = await authority.refresh(snapshot, at);
    signal.throwIfAborted();
    if (!result.ok || result.diagnostics.length || clock() !== at) return false;
    const principal = authority.graph.principalForKey(session.key, at);
    if (!principal) return false;
    if (action === "register") return object.startsWith("media_") && objectPrincipal(object) === principal;
    return action === "write" ? authority.graph.ownerOf(object, at) === principal : authority.graph.checkDirectSee(object, principal, at).allowed;
  };
}
