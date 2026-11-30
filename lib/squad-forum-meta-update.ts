import { isForumObjectId } from "./identity/forum-check";
import { getProductionForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority-runtime";
import { resolveSquadForumMetaSource, type SquadForumMetaRow, type SquadForumMetaSource } from "./squad-forum-meta-store";
import {
  parseSquadForumMetaRecord,
  squadLabelWithinCap,
  verifySquadForumMetaSignOff,
  verifySquadForumMetaSignOffCurrentKey,
} from "./squad-forum-meta";
import { verifySquadForumMetaUpdate } from "./squad-forum-create";
import type { BotStatementSource } from "./forum-bot-statement-admission";

export type SquadMetaUpdateRequest = Readonly<{
  version: 1;
  forumId: string;
  meta: Readonly<{ record: unknown; ownerSignOff: string }>;
}>;

export function parseSquadMetaUpdateRequest(body: unknown): SquadMetaUpdateRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const row = body as Record<string, unknown>;
  if (row.version !== 1 || typeof row.forumId !== "string" || !isForumObjectId(row.forumId, "forum")) return null;
  if (!row.meta || typeof row.meta !== "object" || Array.isArray(row.meta)) return null;
  if (typeof (row.meta as { ownerSignOff?: unknown }).ownerSignOff !== "string") return null;
  return row as SquadMetaUpdateRequest;
}

export class SquadMetaUpdateError extends Error {
  constructor(readonly code: "invalid" | "forbidden" | "unavailable") {
    super(code);
    this.name = "SquadMetaUpdateError";
  }
}

/** Owner-signed meta relabel / re-sign after key rotation (not create). */
export async function updateSquadForumMeta(input: {
  owner: string;
  body: SquadMetaUpdateRequest;
  source: BotStatementSource;
  clock?: () => number;
  metaSource?: SquadForumMetaSource;
}): Promise<{ forumId: string; label: string }> {
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const at = clock();
  const forumId = input.body.forumId;
  const held = await input.source.read(at, AbortSignal.timeout(5000));
  const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
  const refreshed = await authority.refresh(held.snapshot, at);
  if (!refreshed.ok) throw new SquadMetaUpdateError("unavailable");
  if (authority.graph.ownerOf(forumId, at) !== input.owner) throw new SquadMetaUpdateError("forbidden");
  const record = parseSquadForumMetaRecord(input.body.meta.record);
  if (!record || record.forumId !== forumId || record.owner !== input.owner || !squadLabelWithinCap(record.label)) {
    throw new SquadMetaUpdateError("invalid");
  }
  const writerKey = authority.graph.writerKey(input.owner, at, at);
  if (!writerKey) throw new SquadMetaUpdateError("forbidden");
  const metaSource = resolveSquadForumMetaSource(input.metaSource);
  const prior = await metaSource.read(forumId);
  const account = held.snapshot.history?.accounts?.find(
    entry => entry && typeof entry === "object" && (entry as { principal?: string }).principal === input.owner,
  );
  const rotations = Array.isArray((account as { rotations?: unknown } | undefined)?.rotations)
    ? (account as { rotations: readonly unknown[] }).rotations
    : [];
  let priorSeq = 0;
  if (prior) {
    const withCurrent = verifySquadForumMetaSignOffCurrentKey(
      prior.ownerSignOff,
      prior.record,
      rotations,
      at,
      writerKey,
    );
    const withIssued = verifySquadForumMetaSignOff(
      prior.ownerSignOff,
      prior.record,
      rotations,
      prior.record.issuedAt,
    );
    if (withCurrent) priorSeq = withCurrent.seq;
    else if (withIssued) priorSeq = withIssued.seq;
  }
  const verified = verifySquadForumMetaUpdate(
    input.owner,
    forumId,
    input.body.meta,
    held.snapshot,
    at,
    writerKey,
    priorSeq,
  );
  if (!verified || !squadLabelWithinCap(verified.label)) throw new SquadMetaUpdateError("invalid");
  if (!metaSource.write) throw new SquadMetaUpdateError("unavailable");
  const row: SquadForumMetaRow = { record: verified, ownerSignOff: input.body.meta.ownerSignOff };
  await metaSource.write(row);
  const readBack = await metaSource.read(forumId);
  if (!readBack || readBack.ownerSignOff !== row.ownerSignOff) throw new SquadMetaUpdateError("unavailable");
  return { forumId, label: verified.label };
}

export function createSquadMetaUpdateHandler(
  authenticate: (request: Request) => Promise<{ key: string } | null>,
  source: BotStatementSource,
  clock = () => Math.floor(Date.now() / 1000),
) {
  const reply = (status: number, body?: unknown) =>
    Response.json(body ?? { error: "unavailable" }, { status, headers: { "Cache-Control": "no-store" } });
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== "POST") return reply(405);
      const session = await authenticate(request);
      if (!session) return reply(401, { error: "authentication" });
      const at = clock();
      const held = await source.read(at, AbortSignal.timeout(5000));
      const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
      const current = await authority.refresh(held.snapshot, at);
      if (!current.ok) return reply(503);
      const owner = authority.graph.principalForKey(session.key, at);
      if (!owner || authority.graph.writerKey(owner, at, at) !== session.key) return reply(403);
      let raw: unknown;
      try { raw = await request.json(); } catch { return reply(400); }
      const body = parseSquadMetaUpdateRequest(raw);
      if (!body) return reply(400);
      const result = await updateSquadForumMeta({ owner, body, source, clock: () => at });
      return Response.json(result, { status: 200, headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof SquadMetaUpdateError) {
        const status = error.code === "invalid" ? 400 : error.code === "forbidden" ? 403 : 503;
        return reply(status, { error: error.code });
      }
      return reply(503);
    }
  };
}