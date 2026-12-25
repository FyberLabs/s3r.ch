import { base64url } from "jose";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { mintSquadForumId } from "./squad-forum-mint";
import type { SeaPair } from "./identity/sea";

/** Bootstrap ownership rows name the stable principal; signatures use the unlocked current key. */
export async function squadForumBootstrapRows(
  pair: SeaPair,
  at: number,
  owner: string,
  forumId?: string,
) {
  const forum = forumId ?? mintSquadForumId(owner);
  const sign = (kind: AuthorityKind, fields: Record<string, unknown>) => {
    const row = { issuedAt: at, ...fields, sig: "pending" };
    const parsed = parseForumAuthority(kind, row);
    if (!parsed) throw Error("Invalid bootstrap row");
    row.sig = signForumAuthorityRow(kind, row, base64url.decode(pair.priv), pair.pub);
    return { kind, soul: parsed.soul, record: row };
  };
  return [
    sign("object", { object: forum, owner }),
    sign("see", { owner, object: forum, accessor: owner, stated: 1, hamState: 1, from: at, until: at + 86_400 * 365 }),
    sign("post", { owner, object: forum, accessor: owner, stated: 1, hamState: 1, from: at, until: at + 86_400 * 365 }),
  ];
}