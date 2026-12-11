import { iceServerUrls, type IceServer } from "./gun-webrtc";
import { assertPublicHttpUrl } from "./url-guard";

export type TurnIceServer = IceServer;

export type TurnAllocateOk = {
  iceServers: TurnIceServer[];
  expiresAt: string;
};

/** ICE URIs have an opaque authority. Admit only the WebRTC STUN/TURN forms. */
function normalizeIceUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || /\s/.test(raw)) return null;
  const match = /^(stuns?|turns?):(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(?:\?transport=(udp|tcp))?$/i.exec(raw);
  if (!match) return null;

  const [, rawScheme, host, port, rawTransport] = match;
  const scheme = rawScheme.toLowerCase();
  const transport = rawTransport?.toLowerCase();
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;
  if (transport && (scheme.startsWith("stun") || (scheme === "turns" && transport === "udp"))) return null;

  try {
    // Reuse the shared public-address policy, which canonicalizes IP literals
    // before applying it. ICE itself still resolves operator-managed DNS names.
    assertPublicHttpUrl(`https://${host}`);
  } catch {
    return null;
  }
  if (host.toLowerCase().replace(/\.$/, "").endsWith(".ts.net")) return null;
  return `${scheme}:${host}${port ? `:${port}` : ""}${transport ? `?transport=${transport}` : ""}`;
}

export function isPublicIceUrl(url: string): boolean {
  return normalizeIceUrl(url) !== null;
}

export function iceServerHasTurn(server: {
  urls?: string | string[];
  url?: string;
}): boolean {
  return iceServerUrls(server).some(
    (url) => url.startsWith("turn:") || url.startsWith("turns:"),
  );
}

export function admitIceServer(raw: unknown): TurnIceServer | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as {
    urls?: unknown;
    url?: unknown;
    username?: unknown;
    credential?: unknown;
  };
  const rawUrls = iceServerUrls({
    urls: row.urls as string | string[] | undefined,
    url: typeof row.url === "string" ? row.url : undefined,
  });
  const urls: string[] = [];
  for (const url of rawUrls) {
    const normalized = normalizeIceUrl(url);
    if (!normalized) return null;
    urls.push(normalized);
  }
  if (urls.length === 0) return null;
  const admitted: TurnIceServer = {
    urls: urls.length === 1 ? urls[0] : urls,
  };
  if (typeof row.username === "string" && row.username) {
    admitted.username = row.username;
  }
  if (typeof row.credential === "string" && row.credential) {
    admitted.credential = row.credential;
  }
  if (iceServerHasTurn(admitted) && (!admitted.username || !admitted.credential)) {
    return null;
  }
  return admitted;
}

export function parseAllocateResponse(body: unknown): TurnAllocateOk | null {
  if (!body || typeof body !== "object") return null;
  const row = body as { iceServers?: unknown; expiresAt?: unknown };
  if (!Array.isArray(row.iceServers) || row.iceServers.length === 0) return null;
  if (typeof row.expiresAt !== "string" || !Number.isFinite(Date.parse(row.expiresAt))) {
    return null;
  }
  const iceServers: TurnIceServer[] = [];
  for (const server of row.iceServers) {
    const admitted = admitIceServer(server);
    if (!admitted) return null;
    iceServers.push(admitted);
  }
  return { iceServers, expiresAt: row.expiresAt };
}
