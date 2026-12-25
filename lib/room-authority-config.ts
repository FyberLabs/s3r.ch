import { spanFetch } from "./spanopticon";
import { readBoundedIdentityJson } from "./identity/bounded-json";
import { forumAcceptancePolicy } from "./identity/forum-acceptance-receipt";
import type { ForumAuthorityConfig } from "./identity/forum-authority";
import type { LiveSquadSpec } from "./squad-view";

export type RoomAuthorityConfig = {
  origin: string;
  config: ForumAuthorityConfig;
  sessionBase: string;
  authorityEndpoint: string;
  statementEndpoint: string;
  squad: LiveSquadSpec | null;
  meetingTenant?: string;
};

function parseRoomAuthorityConfig(value: unknown): RoomAuthorityConfig | null {
  if (!value || typeof value !== "object") return null;
  const config = value as Record<string, unknown>;
  if (config.authorityEndpoint !== "/forums/authority" ||
      config.statementEndpoint !== "/forums/statement" ||
      config.sessionBase !== "/api/identity/sea" ||
      typeof config.origin !== "string" || !config.config ||
      (config.meetingTenant !== undefined && typeof config.meetingTenant !== "string") ||
      (config.squad !== null && (typeof config.squad !== "object" || Array.isArray(config.squad)))) return null;
  const raw = config.config as Record<string, unknown>;
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const acceptance = raw.acceptance === undefined ? undefined : forumAcceptancePolicy(raw.acceptance);
  if (raw.acceptance !== undefined && !acceptance) return null;
  return { ...config, config: acceptance ? { acceptance } : {} } as RoomAuthorityConfig;
}

/** Runtime-only public projection; the static feed never embeds deployment config. */
export async function readRoomAuthorityConfig(signal: AbortSignal, fetcher: typeof fetch = spanFetch, forum?: string): Promise<RoomAuthorityConfig | null> {
  const endpoint = forum === undefined ? "/forums/client-config" : `/forums/client-config?forum=${encodeURIComponent(forum)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    const response = await fetcher(endpoint, { method: "GET", mode: "same-origin", credentials: "same-origin",
      redirect: "error", cache: "no-store", signal });
    if (!response.ok || response.redirected ||
        response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      await response.body?.cancel();
      signal.throwIfAborted();
      if (response.status !== 503 || response.redirected || attempt > 0) return null;
      // The server retries authority reads within the current session. Give a
      // temporary 503 one new clock second without requiring page navigation.
      await new Promise<void>(resolve => setTimeout(resolve, 1_000));
      continue;
    }
    const body = await readBoundedIdentityJson(response, 32768, signal);
    signal.throwIfAborted();
    return body && typeof body === "object" && "config" in body
      ? parseRoomAuthorityConfig(body.config) : null;
  }
  return null;
}

export async function loadRoomAuthorityConfig(fetcher: typeof fetch, signal?: AbortSignal) {
  return readRoomAuthorityConfig(signal ?? new AbortController().signal, fetcher);
}