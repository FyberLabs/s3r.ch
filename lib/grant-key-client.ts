import { parsePrincipalId } from "sociacl-ids";
import { readBoundedIdentityJson } from "./identity/bounded-json";

export async function readGrantKey(principal: string, issuedAt: number, signal?: AbortSignal) {
  try {
    const query = new URLSearchParams({ principal, issuedAt: String(issuedAt) });
    const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000);
    const response = await fetch(`/api/identity/grant-key?${query}`, {
      credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store", signal: requestSignal,
    });
    if (!response.ok || response.redirected || !response.headers.get("content-type")?.startsWith("application/json")) {
      await response.body?.cancel();
      return null;
    }
    const raw = await readBoundedIdentityJson(response, 512, requestSignal);
    const key = parsePrincipalId(raw && typeof raw === "object" && "currentKey" in raw ? raw.currentKey : null);
    return key.ok ? key.value : null;
  } catch {
    return null;
  }
}
