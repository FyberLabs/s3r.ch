/**
 * Browser consume of same-origin `/api/turn/allocate`.
 *
 * Rule: try the Next hop whenever the SIWE cookie might exist (page load
 * and after sign-in). The route is session-gated. Unsigned / missing env /
 * hop fail → null → keep STUN + `/gun`.
 *
 * Gun `lib/webrtc` sets `opt.rtc` on first opt (`root.once` skips later)
 * and constructs `new RTCPeerConnection(opt.rtc)`. Mutate that same
 * `iceServers` array so later PCs pick up a re-allocate. Do not put
 * credentials on Gun. Do not persist in localStorage.
 */

import {
  GOOGLE_STUN_URL,
  iceServerUrls,
  stunOnlyRtcOptions,
  type BrowserRtcOptions,
  type IceServer,
} from "./gun-webrtc";
import {
  iceServerHasTurn,
  parseAllocateResponse,
  type TurnAllocateOk,
  type TurnIceServer,
} from "./turn-allocation-contract";

const TURN_ALLOCATE_TIMEOUT_MS = 10_000;

export const TURN_ALLOCATE_PATH = "/api/turn/allocate";
export const REALLOCATE_LEAD_MS = 30_000;
export const REALLOCATE_RETRY_MS = 30_000;

export type IceRefreshHandle = {
  stop: () => void;
};

export function iceHasTurn(servers: readonly IceServer[]): boolean {
  return servers.some((server) => iceServerHasTurn(server));
}

export function withGoogleStun(servers: readonly IceServer[]): IceServer[] {
  const hasStun = servers.some((server) =>
    iceServerUrls(server).some((url) => url.startsWith("stun:")),
  );
  if (hasStun) return servers.map((server) => ({ ...server }));
  return [...servers.map((server) => ({ ...server })), { urls: GOOGLE_STUN_URL }];
}

export function rtcOptionsFromAllocation(
  allocation: TurnAllocateOk | null,
): BrowserRtcOptions {
  if (!allocation || allocation.iceServers.length === 0) {
    return stunOnlyRtcOptions();
  }
  // ICE gives direct candidates priority and can select an available relay
  // without an application-level probe or a second signaling exchange.
  return { iceServers: withGoogleStun(allocation.iceServers), iceTransportPolicy: "all" };
}

/** Mutate Gun's closed-over `opt.rtc` so new RTCPeerConnections see TURN. */
export function applyRtcIceServers(
  rtc: BrowserRtcOptions,
  servers: readonly TurnIceServer[],
): void {
  rtc.iceServers = withGoogleStun(servers);
}

export function msUntilReallocate(
  expiresAt: string,
  now = Date.now(),
  leadMs = REALLOCATE_LEAD_MS,
): number {
  const exp = Date.parse(expiresAt);
  if (!Number.isFinite(exp)) return 0;
  return Math.max(0, exp - now - leadMs);
}

export async function fetchTurnAllocate(
  load: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<TurnAllocateOk | null> {
  try {
    const timeout = AbortSignal.timeout(TURN_ALLOCATE_TIMEOUT_MS);
    const response = await load(TURN_ALLOCATE_PATH, {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const allocation = parseAllocateResponse(await response.json());
    return allocation && Date.parse(allocation.expiresAt) > Date.now() ? allocation : null;
  } catch {
    return null;
  }
}

export function startTurnIceRefresh(input: {
  rtc: BrowserRtcOptions;
  expiresAt: string | null;
  fetchAllocate?: () => Promise<TurnAllocateOk | null>;
  now?: () => number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  onApplied?: (allocation: TurnAllocateOk) => void;
}): IceRefreshHandle {
  const setTimer = input.setTimeoutFn ?? setTimeout;
  const clearTimer = input.clearTimeoutFn ?? clearTimeout;
  const fetchAllocate = input.fetchAllocate ?? fetchTurnAllocate;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const arm = (expiresAt: string, wait: number) => {
    if (stopped) return;
    timer = setTimer(() => {
      void (async () => {
        const next = await fetchAllocate();
        if (stopped) return;
        const now = input.now?.() ?? Date.now();
        if (next && Date.parse(next.expiresAt) > now) {
          applyRtcIceServers(input.rtc, next.iceServers);
          input.onApplied?.(next);
          // An issuer repeatedly returning near-expiry credentials must not
          // turn a successful refresh into an immediate request loop.
          arm(next.expiresAt, Math.max(1_000, msUntilReallocate(next.expiresAt, now)));
          return;
        }
        if (Date.parse(expiresAt) <= now) input.rtc.iceServers = stunOnlyRtcOptions().iceServers;
        arm(expiresAt, REALLOCATE_RETRY_MS);
      })();
    }, wait);
  };

  if (input.expiresAt) {
    arm(input.expiresAt, msUntilReallocate(input.expiresAt, input.now?.() ?? Date.now()));
  }
  return {
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimer(timer);
    },
  };
}
