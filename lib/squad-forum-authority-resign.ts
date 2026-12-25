import type { BotStatementSource } from "./forum-bot-statement-admission";
import {
  FORUM_SNAPSHOT_RESPONSE_BYTE_CAP,
  FORUM_SNAPSHOT_ROW_CAP,
  forumOwnerQuotaExceeded,
  forumSnapshotResponseBytes,
} from "./forum-statement-owner-quota";
import {
  forumAuthorityResignDiagnosticsBlock,
  forumAuthorityRotationResignComplete,
  planForumAuthorityRotationResign,
  type ForumAuthorityResignIntent,
} from "./identity/forum-authority-rotation-resign";
import { getProductionForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority-runtime";
import { parseForumAuthority } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";

type AuthorityRow = ForumAuthoritySnapshot["rows"][number];

export type SquadForumAuthorityResignErrorCode = "unavailable" | "not-owner" | "conflict" | "incomplete";

export class SquadForumAuthorityResignError extends Error {
  readonly code: SquadForumAuthorityResignErrorCode;
  constructor(code: SquadForumAuthorityResignErrorCode) {
    super(code);
    this.name = "SquadForumAuthorityResignError";
    this.code = code;
  }
}

async function verifyResignSnapshot(
  forumId: string,
  principal: string,
  currentKey: string,
  at: number,
  snapshot: ForumAuthoritySnapshot,
  clock: () => number,
): Promise<void> {
  const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
  const verified = await authority.refresh(snapshot, at);
  if (!verified.ok || forumAuthorityResignDiagnosticsBlock(verified.diagnostics, snapshot, authority.graph, principal, currentKey, at) ||
      authority.graph.ownerOf(forumId, at) !== principal) {
    throw new SquadForumAuthorityResignError("incomplete");
  }
}

/** Re-sign retired-key forum ownership, grants, memberships, and cancels after owner rotation. */
export async function publishSquadForumAuthorityResign(input: {
  forumId: string;
  owner: string;
  writerKey: string;
  secret: Uint8Array;
  source: BotStatementSource;
  clock?: () => number;
}): Promise<"complete" | "appended"> {
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const at = clock();
  const held = await input.source.read(at, AbortSignal.timeout(5000));
  const snapshot = structuredClone(held.snapshot);
  const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
  const current = await authority.refresh(snapshot, at);
  if (!current.ok) throw new SquadForumAuthorityResignError("unavailable");
  const principal = input.owner;
  if (authority.graph.principalForKey(input.writerKey, at) !== principal ||
      authority.graph.writerKey(principal, at, at) !== input.writerKey) {
    throw new SquadForumAuthorityResignError("not-owner");
  }
  if (forumAuthorityRotationResignComplete(snapshot, principal, input.writerKey, at)) return "complete";
  const guard = () => { if (clock() !== at) throw new SquadForumAuthorityResignError("unavailable"); };
  const sign = async (intent: ForumAuthorityResignIntent): Promise<ForumAuthoritySnapshot["rows"][number]> => {
    guard();
    const sig = signForumAuthorityRow(intent.kind, intent.fields, input.secret, input.writerKey);
    return { kind: intent.kind, soul: intent.soul, record: { ...intent.fields, sig } };
  };
  const planRows = planForumAuthorityRotationResign(snapshot, principal, input.writerKey, at);
  const identity = (row: ForumAuthoritySnapshot["rows"][number]) => {
    const parsed = parseForumAuthority(row.kind, row.record);
    if (!parsed) throw new SquadForumAuthorityResignError("unavailable");
    return JSON.stringify([parsed.kind, parsed.soul, Buffer.from(parsed.bytes).toString("base64")]);
  };
  const signed: AuthorityRow[] = [];
  for (const intent of planRows) signed.push(await sign(intent));
  const seen = new Set(snapshot.rows.map(identity));
  const fresh = signed.filter(row => {
    const key = identity(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const next = { ...snapshot, rows: [...snapshot.rows, ...fresh] };
  if (next.rows.length > FORUM_SNAPSHOT_ROW_CAP ||
      forumSnapshotResponseBytes(input.forumId, principal, at, next) > FORUM_SNAPSHOT_RESPONSE_BYTE_CAP) {
    throw new SquadForumAuthorityResignError("unavailable");
  }
  const enrolled = new Set(snapshot.history.accounts.map(account => account.principal));
  if (!enrolled.has(principal) || forumOwnerQuotaExceeded(next, principal, enrolled.size)) {
    throw new SquadForumAuthorityResignError("unavailable");
  }
  await verifyResignSnapshot(input.forumId, principal, input.writerKey, at, next, clock);
  if (fresh.length === 0) return "complete";
  guard();
  const committed = await input.source.append(held.fence, fresh, guard, AbortSignal.timeout(5000));
  if (!committed) throw new SquadForumAuthorityResignError("conflict");
  const after = await input.source.read(at, AbortSignal.timeout(5000));
  if (!forumAuthorityRotationResignComplete(after.snapshot, principal, input.writerKey, at)) {
    throw new SquadForumAuthorityResignError("incomplete");
  }
  await verifyResignSnapshot(input.forumId, principal, input.writerKey, at, after.snapshot, clock);
  return "appended";
}