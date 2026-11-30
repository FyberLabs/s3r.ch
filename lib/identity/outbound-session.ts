import { readSeaRequestSession } from "./sea-request-session";
import type { Principal } from "./session-keys";
import { lookupCurrentSessionPrincipal } from "./resolve-session-principal";

export async function requireOutboundPrincipalSession(request: Request): Promise<
  | { ok: true; principal: Principal }
  | { ok: false; response: Response }
> {
  const session = await readSeaRequestSession(request);
  if (!session) {
    return {
      ok: false,
      response: Response.json({ error: "unauthorized" }, { status: 401 }),
    };
  }
  const at = Math.floor(Date.now() / 1000);
  const lookup = await lookupCurrentSessionPrincipal(session.key, at);
  if (!lookup.ok) {
    const status = lookup.reason === "unavailable" ? 503 : 401;
    const error = lookup.reason === "unavailable"
      ? "Identity authority unavailable."
      : "unauthorized";
    return { ok: false, response: Response.json({ error }, { status }) };
  }
  return { ok: true, principal: lookup.principal };
}