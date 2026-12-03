import { parseForumAuthority } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { isForumObjectId, isSeaPubkey } from "./identity/forum-check";
import type { SeaPair } from "./identity/sea";

export const SQUAD_CONTRIBUTOR_GRANT_SECONDS = 86_400;

export function signSquadContributorGrant(pair: SeaPair, owner: string, forum: string, contributor: string, at: number) {
  if (!isForumObjectId(forum, "forum") || !isSeaPubkey(owner) || !isSeaPubkey(contributor) ||
      contributor === owner || !Number.isSafeInteger(at) || at <= 0) {
    throw Error("Invalid Squad contributor");
  }
  const secret = Uint8Array.from(atob(pair.priv.replace(/-/g, "+").replace(/_/g, "/") + "="), c => c.charCodeAt(0));
  try {
    return (["see", "post"] as const).map(kind => {
      const record = {
        owner, object: forum, accessor: contributor, issuedAt: at, hamState: at,
        from: at, until: at + SQUAD_CONTRIBUTOR_GRANT_SECONDS, stated: 1, sig: "pending",
      };
      const parsed = parseForumAuthority(kind, record);
      if (!parsed) throw Error("Invalid Squad contributor grant");
      record.sig = signForumAuthorityRow(kind, record, secret, pair.pub);
      return { kind, soul: parsed.soul, record };
    });
  } finally {
    secret.fill(0);
  }
}
