import { readBoundedIdentityJson } from "./bounded-json";

export async function publicLookup(url: URL | string, body?: string) {
  const signal = AbortSignal.timeout(8000);
  const response = await fetch(url, {
    method: body ? "POST" : "GET", body, signal,
    headers: body ? { "Content-Type": "application/json" } : { Accept: "application/json" },
    redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error("Public lookup unavailable");
  }
  return readBoundedIdentityJson(response, 1024 * 1024, signal);
}
