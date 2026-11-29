import type { GunRoot } from "./gun-server";
import { sameOriginGunPeerUrl } from "./gun-peer";

type GunFactory = (opts?: Record<string, unknown>) => GunRoot;

let peer: { origin: string; gun: GunRoot } | undefined;

/** Peer client to the site seed relay (`/gun`), not local radisk (see native-room-bot-gun). */
export function squadForumMetaPeerGun(origin: string): GunRoot {
  if (!origin) throw new Error("Canonical site origin required for squad forum meta peer");
  if (peer?.origin === origin) return peer.gun;
  const url = sameOriginGunPeerUrl(origin);
  // Gun is CJS. Keep it out of the Next bundle via serverExternalPackages.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Gun = require("gun") as GunFactory;
  peer = {
    origin,
    gun: Gun({
      peers: [url],
      radisk: false,
      localStorage: false,
      multicast: false,
      axe: false,
    }),
  };
  return peer.gun;
}