import { readBoundedIdentityJson } from "./bounded-json";
import type { ForumAuthoritySnapshot } from "./forum-authority";
import { planForumAuthorityRotationResign } from "./forum-authority-rotation-resign";
import { signForumAuthorityRow } from "./forum-authority-sign";
import type { SeaPair } from "./sea";

// Re-plan from the owner's signed history locally. Never sign server-provided
// replacement fields or send keyring material to the statement service.
export async function finishForumRotation(principal: string, pair: SeaPair, signal: AbortSignal,
  guard: () => void, approve: (details: string) => Promise<boolean>, send: typeof fetch = fetch) {
  const post = async (body: unknown) => {
    guard();
    const response = await send("/api/squad/rotation", {
      method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
    });
    if (!response.ok || response.redirected) throw Error("Forum rotation unavailable");
    const value = await readBoundedIdentityJson(response, 4 * 1024 * 1024, signal);
    guard();
    return value;
  };
  const view = await post({ principal }) as ForumAuthoritySnapshot;
  const issuedAt = view.completeThrough;
  if (!Number.isSafeInteger(issuedAt) || !Array.isArray(view.rows) || view.rows.length > 1024)
    throw Error("Invalid forum rotation snapshot");
  const intents = planForumAuthorityRotationResign(view, principal, pair.pub, issuedAt);
  if (intents.length) {
    const details = JSON.stringify(intents.map(({ kind, fields }) => ({ kind, fields })), null, 2);
    if (await approve(details) !== true) throw Error("Forum rotation declined");
    guard();
  }
  const secret = Buffer.from(pair.priv, "base64url");
  try {
    const signatures = intents.map(({ kind, fields }) => signForumAuthorityRow(kind, fields, secret, pair.pub));
    const confirmed = await post({ principal, issuedAt, signatures });
    if (!confirmed || typeof confirmed !== "object" || !("complete" in confirmed) || confirmed.complete !== true)
      throw Error("Forum rotation incomplete");
  } finally {
    secret.fill(0);
  }
}
