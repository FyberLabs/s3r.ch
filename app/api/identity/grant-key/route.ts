import { parsePrincipalId } from "sociacl-ids";
import { getSquadForumServer } from "@/lib/squad-forum-server";
import { requestHost, requestIsSecure } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
const deny = (status: number) => Response.json({ error: "grant-key-unavailable" }, { status, headers });
const clock = () => Math.floor(Date.now() / 1000);

/** Resolve one owner key from the configured authority source for an enrolled reader. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const principal = parsePrincipalId(searchParams.get("principal"));
  const rawAt = searchParams.get("issuedAt");
  const issuedAt = Number(rawAt);
  if (!principal.ok || !rawAt || !/^\d{1,16}$/.test(rawAt) || !Number.isSafeInteger(issuedAt)) return deny(400);
  try {
    const server = getSquadForumServer();
    if (!server) return deny(503);
    if (!requestIsSecure(request) || `https://${requestHost(request)}` !== server.origin) return deny(403);
    const session = await server.services.authenticate(request);
    if (!session) return deny(401);
    for (let attempt = 0; attempt < 2; attempt++) {
      const at = clock();
      if (issuedAt > at) return deny(400);
      const result = await server.services.grantKeyForReader(session.key, principal.value, issuedAt, at);
      request.signal.throwIfAborted();
      if (clock() !== at) continue;
      if (result.status === "ready") return Response.json({ currentKey: result.key }, { headers });
      return deny(result.status === "unauthorized" ? 401 : result.status === "missing" ? 404 : 503);
    }
    return deny(503);
  } catch {
    return deny(503);
  }
}
