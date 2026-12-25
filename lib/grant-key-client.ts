import { spanFetch } from "./spanopticon";
import { parsePrincipalId } from "sociacl-ids";
import { readBoundedIdentityJson } from "./identity/bounded-json";

type GrantKeyResult =
  | { status: "ready"; key: string }
  | { status: "denied" | "unavailable" };

export async function readGrantKey(principal: string, issuedAt: number, signal?: AbortSignal, fetcher: typeof fetch = spanFetch): Promise<GrantKeyResult> {
  try {
    const query = new URLSearchParams({ principal, issuedAt: String(issuedAt) });
    const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000);
    const response = await fetcher(`/grants?${query}`, {
      credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store", signal: requestSignal,
    });
    if (!response.ok || response.redirected || !response.headers.get("content-type")?.startsWith("application/json")) {
      await response.body?.cancel();
      return { status: response.status === 429 || response.status >= 500 ? "unavailable" : "denied" };
    }
    const raw = await readBoundedIdentityJson(response, 512, requestSignal);
    const key = parsePrincipalId(raw && typeof raw === "object" && "currentKey" in raw ? raw.currentKey : null);
    return key.ok ? { status: "ready", key: key.value } : { status: "denied" };
  } catch {
    return { status: signal?.aborted ? "denied" : "unavailable" };
  }
}
