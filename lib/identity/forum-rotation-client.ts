import { base64url } from "jose";
import { spanFetch } from "../spanopticon";
import { readBoundedIdentityJson } from "./bounded-json";
import type { ForumAuthoritySnapshot } from "./forum-authority";
import { planForumAuthorityRotationResign } from "./forum-authority-rotation-resign";
import { signForumAuthorityRow } from "./forum-authority-sign";
import type { SeaPair } from "./sea";

// Re-plan from the owner's signed history locally. Never sign server-provided
// replacement fields or send keyring material to the statement service.
export async function finishForumRotation(principal: string, pair: SeaPair, signal: AbortSignal,
  guard: () => void, approve: (details: string) => Promise<boolean>, send: typeof fetch = spanFetch) {
  const post = async (body: unknown) => {
    guard();
    const response = await send("/forums/rotation", {
      method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
    });
    if (!response.ok || response.redirected) throw Error("Forum rotation unavailable");
    const value = await readBoundedIdentityJson(response, 4 * 1024 * 1024, signal);
    guard();
    return value;
  };
  const prepare = async () => {
    const view = await post({ principal }) as ForumAuthoritySnapshot;
    const issuedAt = view.completeThrough;
    if (!Number.isSafeInteger(issuedAt) || !Array.isArray(view.rows) || view.rows.length > 1024)
      throw Error("Invalid forum rotation snapshot");
    const intents = planForumAuthorityRotationResign(view, principal, pair.pub, issuedAt);
    // Only the issuance second may advance while the owner reads the batch.
    const details = JSON.stringify(intents.map(({ kind, fields }) => {
      const { issuedAt: _issuedAt, sig: _sig, ...permission } = fields;
      return { kind, permission };
    }), null, 2);
    return { issuedAt, intents, details, history: JSON.stringify([view.rows, view.history.accounts]) };
  };
  let batch = await prepare();
  if (batch.intents.length) {
    if (await approve(batch.details) !== true) throw Error("Forum rotation declined");
    const fresh = await prepare();
    if (fresh.details !== batch.details || fresh.history !== batch.history || fresh.issuedAt < batch.issuedAt)
      throw Error("Forum permissions changed during review");
    batch = fresh;
  }
  const { issuedAt, intents } = batch;
  const secret = base64url.decode(pair.priv);
  try {
    const signatures = intents.map(({ kind, fields }) => signForumAuthorityRow(kind, fields, secret, pair.pub));
    const confirmed = await post({ principal, issuedAt, signatures });
    if (!confirmed || typeof confirmed !== "object" || !("complete" in confirmed) || confirmed.complete !== true)
      throw Error("Forum rotation incomplete");
  } finally {
    secret.fill(0);
  }
}
