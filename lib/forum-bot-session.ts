import { createSeaSessionClient } from "./identity/sea-session-client";
import type { SeaPair } from "./identity/sea";
import { serviceTarget } from "./spanopticon";

/** Bot proofs retain the site audience. Only the configured forum service receives the bearer. */
export function createBotSession(input: {
  origin: string; pair: SeaPair; fetch?: typeof fetch; timeoutMs?: number;
  authUrl?: string; forumsUrl?: string;
}) {
  const auth = input.authUrl ?? process.env.FORUM_BOT_AUTH_URL;
  const forums = input.forumsUrl ?? process.env.NEXT_PUBLIC_FORUMS_URL;
  const send = input.fetch ?? fetch;
  let token: string | undefined;
  let epoch = 0;
  async function request(path: string, routes: Record<string,string | undefined>, init?: RequestInit, bearer?: string) {
    const url = serviceTarget(path, routes);
    if (url.origin === input.origin) throw Error("External service endpoint required");
    const headers = new Headers(init?.headers);
    headers.delete("Cookie");
    headers.delete("Authorization");
    if (bearer) headers.set("Authorization", "Bearer " + bearer);
    const signal = AbortSignal.any([AbortSignal.timeout(input.timeoutMs ?? 1500), ...(init?.signal ? [init.signal] : [])]);
    const response = await send(url.href, {...init, headers, credentials:"omit", mode:"cors", redirect:"error", cache:"no-store", signal});
    if (response.redirected) {
      await response.body?.cancel();
      throw Error("Bot session redirect refused");
    }
    return response;
  }
  return Object.freeze({
    async signIn(signal?: AbortSignal) {
      const attempt = ++epoch;
      token = undefined;
      const client = createSeaSessionClient({
        origin: input.origin, base: "/auth",
        fetch: (target, init) => request(String(target), {auth}, init),
        acceptBearer(value) { if (attempt === epoch) token = value; },
      });
      return await client.signIn(input.pair, signal) && attempt === epoch;
    },
    async fetch(target: RequestInfo | URL, init?: RequestInit) {
      if (!token) throw Error("Bot sign-in required");
      return request(String(target), {forums}, init, token);
    },
    async close() { epoch++; token = undefined; },
  });
}
