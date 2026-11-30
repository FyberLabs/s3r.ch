import type { FeedGun } from "@/components/GunPeerProvider";
import type { SeaPair } from "./identity/sea";
import {
  parseSquadForumMetaWire,
  type SquadForumMetaWire,
} from "./squad-forum-meta-graph";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  SQUAD_FORUM_META_TYPE,
} from "./squad-forum-meta";
import { squadForumMetaSoul } from "./squad-forum-meta";
import type { SquadForumMetaRow } from "./squad-forum-meta-store";

function seaPrivBytes(pair: SeaPair): Uint8Array | null {
  try {
    const privPad = "=".repeat((4 - (pair.priv.length % 4)) % 4);
    const privBin = atob(pair.priv.replace(/-/g, "+").replace(/_/g, "/") + privPad);
    const bytes = new Uint8Array(privBin.length);
    for (let i = 0; i < privBin.length; i++) bytes[i] = privBin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function readSquadForumMetaRowFromGun(
  gun: FeedGun,
  forumId: string,
): Promise<SquadForumMetaRow | null> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: SquadForumMetaRow | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const soul = squadForumMetaSoul(forumId).split("/");
    let node: FeedGun = gun;
  for (const part of soul) node = node.get(part);
    const off = node.on(data => {
      off.off?.();
      finish(parseSquadForumMetaWire(data as SquadForumMetaWire));
    });
    setTimeout(() => finish(null), 2_000);
  });
}

/** Re-sign squad display meta with the owner's current unlocked SEA key after rotation. */
export async function postSquadForumMetaResign(input: {
  forumId: string;
  owner: string;
  label: string;
  seq: number;
  pair: SeaPair;
  issuedAt?: number;
}): Promise<boolean> {
  const at = input.issuedAt ?? Math.floor(Date.now() / 1000);
  const draft = {
    type: SQUAD_FORUM_META_TYPE,
    forumId: input.forumId,
    owner: input.owner,
    label: input.label.trim(),
    issuedAt: at,
    seq: input.seq,
    stated: 1 as const,
  };
  const record = parseSquadForumMetaRecord(draft);
  if (!record) return false;
  const privBytes = seaPrivBytes(input.pair);
  if (!privBytes) return false;
  const ownerSignOff = signSquadForumMetaSignOff(privBytes, record, input.pair.pub);
  if (!ownerSignOff) return false;
  const response = await fetch("/api/squad/meta", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1,
      forumId: input.forumId,
      meta: { record, ownerSignOff },
    }),
  });
  return response.ok;
}