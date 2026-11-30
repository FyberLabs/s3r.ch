import { sameOriginGunPeerUrl } from "./gun-peer";

type GunRef = {
  get(key: string): GunRef;
  map(): { on(callback: (value: unknown, key: string, at: unknown, event: { off(): void }) => void): void };
  once(callback: (value: Record<string, unknown> | undefined) => void): void;
  put(value: unknown, callback?: (ack: { err?: unknown }) => void): void;
};

let peer: { url: string; root: GunRef } | undefined;

/** Connect server publishers to the site's seed relay with local persistence disabled. */
export function getGunSeedPeer(origin: string): GunRef {
  const url = sameOriginGunPeerUrl(origin);
  if (!peer || peer.url !== url) {
    // Gun stays external to the Next.js bundle and connects only when used.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Gun = require("gun") as (options: Record<string, unknown>) => GunRef;
    peer = { url, root: Gun({ peers: [url], radisk: false, localStorage: false, multicast: false, axe: false }) };
  }
  return peer.root;
}
