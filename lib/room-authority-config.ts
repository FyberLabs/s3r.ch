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
};

function parseRoomAuthorityConfig(value: unknown): RoomAuthorityConfig | null {
  if (!value || typeof value !== "object") return null;
  const config = value as Record<string, unknown>;
  if (config.authorityEndpoint !== "/api/squad/authority" ||
      config.statementEndpoint !== "/api/squad/statement" ||
      config.sessionBase !== "/api/identity/sea" ||
      typeof config.origin !== "string" || !config.config ||
      (config.squad !== null && (typeof config.squad !== "object" || Array.isArray(config.squad)))) return null;
  const raw = config.config as Record<string, unknown>;
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const acceptance = raw.acceptance === undefined ? undefined : forumAcceptancePolicy(raw.acceptance);
  if (raw.acceptance !== undefined && !acceptance) return null;
  return { ...config, config: acceptance ? { acceptance } : {} } as RoomAuthorityConfig;
}

/** Runtime-only public projection; the static feed never embeds deployment config. */
export async function readRoomAuthorityConfig(signal: AbortSignal, fetcher: typeof fetch = fetch, forum?: string): Promise<RoomAuthorityConfig | null> {
  signal.throwIfAborted();
  const endpoint = forum === undefined ? "/api/squad/client-config" : `/api/squad/client-config?forum=${encodeURIComponent(forum)}`;
  const response = await fetcher(endpoint, { method: "GET", mode: "same-origin", credentials: "same-origin",
    redirect: "error", cache: "no-store", signal });
  if (!response.ok || response.redirected ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    await response.body?.cancel();
    return null;
  }
  const body = await readBoundedIdentityJson(response, 32768, signal);
  signal.throwIfAborted();
  const config = body && typeof body === "object" && "config" in body ? parseRoomAuthorityConfig((body as { config: unknown }).config) : null;
  return config;
}

export async function loadRoomAuthorityConfig(fetcher: typeof fetch, signal?: AbortSignal) {
  return readRoomAuthorityConfig(signal ?? new AbortController().signal, fetcher);
}