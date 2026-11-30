import { p256 } from "@noble/curves/nist.js";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { verifyForumAuthorityRowAtEdge } from "./identity/forum-authority-sign";
import { forumRowEdgeContext } from "./identity/forum-edge-verify";
import { isForumObjectId, sameEmbeddedPrincipal } from "./identity/forum-check";
import type { LiveSquadSpec } from "./squad-view";
import { squadView } from "./squad-view";
import type { BotStatementSource } from "./forum-bot-statement-admission";
import {
  getProductionForumAuthority,
  getRuntimeForumOwnerChainFloorStore,
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthoritySnapshot,
} from "./identity/forum-authority-runtime";
import { readForumOwnerChainFloor, type ForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { resolveForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor-resolve";
import { roomAuthorityDiagnosticsBlock } from "./room-authority-diagnostics";
import {
  FORUM_SNAPSHOT_RESPONSE_BYTE_CAP,
  FORUM_SNAPSHOT_ROW_CAP,
  forumOwnerQuotaExceeded,
  forumSnapshotResponseBytes,
} from "./forum-statement-owner-quota";
import { readBoundedSquadCreateBody, SquadCreateBodyError } from "./squad-create-request-body";
import { resolveSquadForumMetaSource, type SquadForumMetaSource } from "./squad-forum-meta-store";
import { parsePrincipalId } from "sociacl-ids";
import {
  parseSquadForumMetaRecord,
  squadForumMetaBytes,
  squadLabelWithinCap,
  SQUAD_FORUM_META_PURPOSE,
  type SquadForumMetaRecord,
} from "./squad-forum-meta";
import { ownerChainContext, verifyOwnerCurrentKeyRowSignOff } from "./identity/forum-owner-chain";

export type SquadCreateErrorCode = "exists" | "bootstrap" | "unavailable" | "invalid" | "not-enrolled" | "conflict";

export class SquadCreateError extends Error {
  readonly code: SquadCreateErrorCode;
  constructor(code: SquadCreateErrorCode) {
    super(code);
    this.name = "SquadCreateError";
    this.code = code;
  }
}

export type SquadCreateRequest = Readonly<{
  version: 1;
  label: string;
  forumId?: string;
  rows: readonly Readonly<{ kind: AuthorityKind; soul: string; record: unknown }>[];
  meta: Readonly<{ record: unknown; ownerSignOff: string }>;
}>;

export function parseSquadCreateRequest(body: unknown): SquadCreateRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const row = body as Record<string, unknown>;
  if (row.version !== 1 || typeof row.label !== "string" || !squadLabelWithinCap(row.label)) return null;
  if (typeof row.forumId !== "string" || !isForumObjectId(row.forumId, "forum")) return null;
  if (!Array.isArray(row.rows) || row.rows.length < 1 || row.rows.length > 12) return null;
  if (!row.meta || typeof row.meta !== "object" || Array.isArray(row.meta)) return null;
  if (typeof (row.meta as { ownerSignOff?: unknown }).ownerSignOff !== "string") return null;
  for (const envelope of row.rows) {
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return null;
    const keys = Object.keys(envelope).sort((left, right) => left.localeCompare(right, "en")).join();
    if (keys !== "kind,record,soul") return null;
  }
  return row as SquadCreateRequest;
}

/** Verify bootstrap rows: one object on forumId owned by session key, owner see/post on forum. */
export async function verifySquadBootstrapRows(
  owner: string,
  forumId: string,
  rows: SquadCreateRequest["rows"],
  snapshot: { history?: { accounts?: readonly { principal: string; rotations?: unknown }[] } },
  at: number,
  writerKey: string,
  floorStore?: ForumOwnerChainFloorStore,
): Promise<boolean> {
  let resolvedFloor: ForumOwnerChainFloorStore;
  try {
    resolvedFloor = resolveForumOwnerChainFloorStore(floorStore);
  } catch {
    return false;
  }
  const ownerFloor = await readForumOwnerChainFloor(resolvedFloor, owner);
  if (!sameEmbeddedPrincipal(owner, forumId)) return false;
  let objectOk = false, seeOk = false, postOk = false;
  for (const envelope of rows) {
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    if (!parsed || parsed.soul !== envelope.soul) return false;
    if (parsed.row.issuedAt > at) return false;
    const edge = forumRowEdgeContext(
      { completeThrough: at, rows: [], history: snapshot.history as ForumAuthoritySnapshot["history"] },
      owner,
      at,
      writerKey,
      ownerFloor,
    );
    if (!verifyForumAuthorityRowAtEdge(parsed.kind, parsed.row, edge)) return false;
    switch (parsed.kind) {
      case "object": {
        const record = parsed.row;
        if (record.owner !== owner || record.object !== forumId) return false;
        objectOk = true;
        break;
      }
      case "see": {
        const record = parsed.row;
        if (record.owner !== owner || record.object !== forumId || record.accessor !== owner || record.stated !== 1) return false;
        seeOk = true;
        break;
      }
      case "post": {
        const record = parsed.row;
        if (record.owner !== owner || record.object !== forumId || record.accessor !== owner || record.stated !== 1) return false;
        postOk = true;
        break;
      }
      case "object-set":
      default:
        return false;
    }
  }
  return objectOk && seeOk && postOk;
}

function verifySquadForumMetaSignoff(
  owner: string,
  record: SquadForumMetaRecord,
  meta: { ownerSignOff?: unknown },
  snapshot: { history?: { accounts?: readonly { principal: string; rotations?: unknown }[] } },
  at: number,
  writerKey: string,
): SquadForumMetaRecord | null {
  const account = snapshot.history?.accounts?.find(a => a.principal === owner);
  const rotations = Array.isArray(account?.rotations) ? account.rotations : [];
  if (typeof meta.ownerSignOff !== "string" || !meta.ownerSignOff.startsWith("OSF1:")) return null;
  const ownerId = parsePrincipalId(owner);
  const keyId = parsePrincipalId(writerKey);
  if (!ownerId.ok || !keyId.ok) return null;
  const signature = meta.ownerSignOff.slice("OSF1:".length);
  const verified = verifyOwnerCurrentKeyRowSignOff(
    ownerId.value,
    rotations,
    ownerChainContext(at),
    SQUAD_FORUM_META_PURPOSE,
    squadForumMetaBytes(record),
    signature,
    keyId.value,
  );
  if (!verified.ok) return null;
  return record;
}

export function verifySquadForumMetaCreate(
  owner: string,
  forumId: string,
  label: string,
  meta: SquadCreateRequest["meta"],
  snapshot: { history?: { accounts?: readonly { principal: string; rotations?: unknown }[] } },
  at: number,
  writerKey: string,
): SquadForumMetaRecord | null {
  const record = parseSquadForumMetaRecord(meta.record);
  if (!record || record.forumId !== forumId || record.owner !== owner || record.label !== label.trim() || record.seq !== 1) return null;
  return verifySquadForumMetaSignoff(owner, record, meta, snapshot, at, writerKey);
}

export function verifySquadForumMetaUpdate(
  owner: string,
  forumId: string,
  meta: SquadCreateRequest["meta"],
  snapshot: { history?: { accounts?: readonly { principal: string; rotations?: unknown }[] } },
  at: number,
  writerKey: string,
  priorSeq: number,
): SquadForumMetaRecord | null {
  const record = parseSquadForumMetaRecord(meta.record);
  if (!record || record.forumId !== forumId || record.owner !== owner || record.seq !== priorSeq + 1) return null;
  return verifySquadForumMetaSignoff(owner, record, meta, snapshot, at, writerKey);
}

/** @deprecated use verifySquadForumMetaCreate or verifySquadForumMetaUpdate */
export function verifySquadForumMeta(
  owner: string,
  forumId: string,
  label: string,
  meta: SquadCreateRequest["meta"],
  snapshot: { history?: { accounts?: readonly { principal: string; rotations?: unknown }[] } },
  at: number,
  writerKey: string,
): SquadForumMetaRecord | null {
  return verifySquadForumMetaCreate(owner, forumId, label, meta, snapshot, at, writerKey);
}

export async function createSquadForum(input: {
  owner: string;
  body: SquadCreateRequest;
  source: BotStatementSource;
  clock?: () => number;
  metaSource?: SquadForumMetaSource;
}): Promise<LiveSquadSpec> {
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const at = clock();
  const forumId = input.body.forumId;
  if (!forumId || !isForumObjectId(forumId, "forum")) throw new SquadCreateError("invalid");
  const spec = squadView({ forumId, owner: input.owner, label: input.body.label.trim() });
  const held = await input.source.read(at, AbortSignal.timeout(5000));
  const snapshot = structuredClone(held.snapshot);
  const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
  const current = await authority.refresh(snapshot, at);
  if (!current.ok) throw new SquadCreateError("unavailable");
  const accounts = snapshot.history?.accounts ?? [];
  const enrolled = new Set(accounts.map(a => a.principal));
  if (!enrolled.has(input.owner)) throw new SquadCreateError("not-enrolled");
  if (snapshot.rows.length > FORUM_SNAPSHOT_ROW_CAP ||
      forumSnapshotResponseBytes(forumId, input.owner, at, snapshot) > FORUM_SNAPSHOT_RESPONSE_BYTE_CAP) {
    throw new SquadCreateError("unavailable");
  }
  if (forumOwnerQuotaExceeded(snapshot, input.owner, Math.max(1, accounts.length), input.body.rows.length)) {
    throw new SquadCreateError("unavailable");
  }
  const writerKey = authority.graph.writerKey(input.owner, at, at);
  const trimmedLabel = input.body.label.trim();
  const verifiedMeta = writerKey
    ? verifySquadForumMeta(input.owner, forumId, trimmedLabel, input.body.meta, snapshot, at, writerKey)
    : null;
  const runtimeFloor = getRuntimeForumOwnerChainFloorStore();
  if (!writerKey || !(await verifySquadBootstrapRows(input.owner, forumId, input.body.rows, snapshot, at, writerKey, runtimeFloor)) ||
      !verifiedMeta) {
    throw new SquadCreateError("bootstrap");
  }
  const metaSource = resolveSquadForumMetaSource(input.metaSource);
  if (!metaSource.write) throw new SquadCreateError("unavailable");
  const metaRow = {
    record: verifiedMeta,
    ownerSignOff: input.body.meta.ownerSignOff,
  };
  const existingOwner = authority.graph.ownerOf(forumId, at);
  if (existingOwner && existingOwner !== input.owner) throw new SquadCreateError("exists");
  if (existingOwner === input.owner) {
    const row = await metaSource.read(forumId);
    const sameMeta =
      row &&
      row.ownerSignOff === metaRow.ownerSignOff &&
      parseSquadForumMetaRecord(row.record)?.label === verifiedMeta.label;
    if (sameMeta) return { forumId: spec.forumId, owner: spec.owner, label: spec.label };
    throw new SquadCreateError("conflict");
  }
  try {
    await metaSource.write(metaRow);
  } catch {
    throw new SquadCreateError("unavailable");
  }
  const written = await metaSource.read(forumId);
  if (!written || written.ownerSignOff !== metaRow.ownerSignOff) throw new SquadCreateError("unavailable");
  const additions = input.body.rows.map(row => ({ ...row }));
  const next = { ...snapshot, rows: [...snapshot.rows, ...additions] };
  const verified = await authority.refresh(next, at);
  if (!verified.ok || roomAuthorityDiagnosticsBlock(verified.diagnostics, next, authority.graph)) {
    throw new SquadCreateError("bootstrap");
  }
  if (authority.graph.ownerOf(forumId, at) !== input.owner) throw new SquadCreateError("bootstrap");
  const guard = () => { if (clock() !== at) throw new SquadCreateError("unavailable"); };
  const committed = await input.source.append(held.fence, additions, guard, AbortSignal.timeout(5000));
  if (!committed) {
    if (authority.graph.ownerOf(forumId, at) === input.owner) {
      const row = await metaSource.read(forumId);
      if (row && row.ownerSignOff === metaRow.ownerSignOff) {
        return { forumId: spec.forumId, owner: spec.owner, label: spec.label };
      }
    }
    throw new SquadCreateError("conflict");
  }
  return { forumId: spec.forumId, owner: spec.owner, label: spec.label };
}

export function createSquadForumHandler(
  authenticate: (request: Request) => Promise<{ key: string } | null>,
  source: BotStatementSource,
  clock = () => Math.floor(Date.now() / 1000),
  metaSource?: SquadForumMetaSource,
) {
  const reply = (status: number, body?: unknown) =>
    Response.json(body ?? { error: "unavailable" }, { status, headers: { "Cache-Control": "no-store" } });
  const statusFor: Record<SquadCreateErrorCode, number> = {
    exists: 409,
    bootstrap: 403,
    invalid: 400,
    "not-enrolled": 403,
    conflict: 409,
    unavailable: 503,
  };
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== "POST") return reply(405, { error: "method" });
      const session = await authenticate(request);
      if (!session) return reply(401, { error: "authentication" });
      const at = clock();
      const held = await source.read(at, AbortSignal.timeout(5000));
      const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, () => at);
      const refreshed = await authority.refresh(held.snapshot, at);
      if (!refreshed.ok) return reply(503, { error: "unavailable" });
      const owner = authority.graph.principalForKey(session.key, at);
      if (!owner || authority.graph.writerKey(owner, at, at) !== session.key) return reply(403, { error: "not-enrolled" });
      let raw: unknown;
      try {
        raw = await readBoundedSquadCreateBody(request);
      } catch (error) {
        if (error instanceof SquadCreateBodyError) {
          if (error.code === "too-large") return reply(413, { error: "too-large" });
          return reply(400, { error: "request" });
        }
        return reply(400, { error: "request" });
      }
      const body = parseSquadCreateRequest(raw);
      if (!body?.forumId) return reply(400, { error: "request" });
      try {
        squadView({ forumId: body.forumId, owner, label: body.label.trim() });
      } catch {
        return reply(400, { error: "request" });
      }
      const spec = await createSquadForum({ owner, body, source, clock: () => at, metaSource });
      return Response.json({ squad: spec }, { status: 201, headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof SquadCreateError) {
        return reply(statusFor[error.code], { error: error.code });
      }
      return reply(503, { error: "unavailable" });
    }
  };
}