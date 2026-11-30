import { readSeaRequestSessionResult } from "./sea-request-session";
import type { Principal } from "./session-keys";

export async function requireOutboundPrincipalSession(request: Request): Promise<
  | { ok: true; principal: Principal }
  | { ok: false; response: Response }
> {
  const session = await readSeaRequestSessionResult(request);
  if (session.ok) return { ok: true, principal: session.session.principal };
  const unavailable = session.reason === "unavailable";
  return { ok: false, response: Response.json({ error: unavailable ? "identity-unavailable" : "unauthorized" }, {
    status: unavailable ? 503 : 401,
  }) };
}
