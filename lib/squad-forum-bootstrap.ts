import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { mintSquadForumId } from "./squad-forum-mint";
import type { SeaPair } from "./identity/sea";
import { mintSquadForumLabelSetId, SQUAD_FORUM_LABEL_PREDICATE, squadForumLabelChunks } from "./squad-forum-label";

/** Bootstrap ownership rows name the stable principal; signatures use the unlocked current key. */
export async function squadForumBootstrapRows(
  pair: SeaPair,
  at: number,
  owner: string,
  forumId?: string,
  label = "Squad",
) {
  const forum = forumId ?? mintSquadForumId(owner);
  const trimmedLabel = label.trim();
  if (!trimmedLabel) throw Error("Squad label required");
  const sign = (kind: AuthorityKind, fields: Record<string, unknown>) => {
    const row = { issuedAt: at, ...fields, sig: "pending" };
    const parsed = parseForumAuthority(kind, row);
    if (!parsed) throw Error("Invalid bootstrap row");
    row.sig = signForumAuthorityRow(kind, row, Buffer.from(pair.priv, "base64url"), pair.pub);
    return { kind, soul: parsed.soul, record: row };
  };
  return [
    sign("object", { object: forum, owner }),
    sign("see", { owner, object: forum, accessor: owner, stated: 1, hamState: 1, from: at, until: at + 86_400 * 365 }),
    sign("post", { owner, object: forum, accessor: owner, stated: 1, hamState: 1, from: at, until: at + 86_400 * 365 }),
    sign("object-set", {
      owner,
      object: forum,
      predicate: SQUAD_FORUM_LABEL_PREDICATE,
      set: mintSquadForumLabelSetId(owner, trimmedLabel),
      stated: 1,
      hamState: 1,
      cancels: [...squadForumLabelChunks(trimmedLabel)],
    }),
  ];
}