import type { BotStatementSource } from "./forum-bot-statement-admission";
import {
  FORUM_SNAPSHOT_RESPONSE_BYTE_CAP, FORUM_SNAPSHOT_ROW_CAP,
  forumOwnerQuotaExceeded, forumSnapshotResponseBytes,
} from "./forum-statement-owner-quota";
import {
  appendForumAuthorityRotationResign, authorityPrincipal, forumAuthorityResignDiagnosticsBlock,
  forumAuthorityRotationResignComplete,
} from "./identity/forum-authority-rotation-resign";
import { getProductionForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority-runtime";
import { parseForumAuthority } from "./identity/forum-authority-records";
import { forumRowEdgeContext, verifyForumAuthorityRowAtEdge } from "./identity/forum-edge-verify";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { readBoundedIdentityJson } from "./identity/bounded-json";
import { matchesBrowserOrigin } from "./request-origin";

type Source = {
  source: BotStatementSource;
  authenticate(request: Request): Promise<{ key: string } | null>;
  origin: string;
  clock?: () => number;
};

function owned(row: ForumAuthoritySnapshot["rows"][number], principal: string) {
  const parsed = parseForumAuthority(row.kind, row.record);
  return parsed && authorityPrincipal(parsed) === principal;
}

async function checkSnapshot(snapshot: ForumAuthoritySnapshot, principal: string, writerKey: string,
  at: number, clock: () => number, requireComplete: boolean) {
  const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, clock);
  const verified = await authority.refresh(snapshot, at);
  if (!verified.ok || clock() !== at || authority.graph.principalForKey(writerKey, at) !== principal ||
      authority.graph.writerKey(principal, at, at) !== writerKey) throw Error("Rotation authority unavailable");
  if (!requireComplete) return;
  const diagnostics = verified.diagnostics.filter(d => owned(snapshot.rows[d.index], principal));
  if (forumAuthorityResignDiagnosticsBlock(diagnostics, snapshot, authority.graph, principal, writerKey, at) ||
      !forumAuthorityRotationResignComplete(snapshot, principal, writerKey, at)) throw Error("Incomplete rotation");
}

// Recompute the entire batch from fresh server state. The browser supplies only
// signatures, never replacement fields, a principal's private key, or a fence.
export async function publishSquadForumAuthorityResign(input: {
  source: BotStatementSource; principal: string; writerKey: string; issuedAt: number;
  signatures: readonly string[]; signal: AbortSignal; clock: () => number;
}) {
  const { source, principal, writerKey, issuedAt, signatures, signal, clock } = input;
  const at = clock();
  const guard = () => {
    signal.throwIfAborted();
    if (clock() !== at || !Number.isSafeInteger(issuedAt) || issuedAt > at || at - issuedAt > 60)
      throw Error("Stale rotation");
  };
  guard();
  const { snapshot, fence } = await source.read(at, signal);
  await checkSnapshot(snapshot, principal, writerKey, at, clock, false);
  const edge = forumRowEdgeContext(snapshot, principal, at, writerKey);
  let index = 0;
  const result = await appendForumAuthorityRotationResign({
    snapshot, fence, principal, currentKey: writerKey, at: issuedAt, signal, guard,
    sign: async intent => {
      const record = { ...intent.fields, sig: signatures[index++] };
      if (!verifyForumAuthorityRowAtEdge(intent.kind, record, edge)) throw Error("Invalid rotation signature");
      return { kind: intent.kind, soul: intent.soul, record };
    },
    append: async (expected, rows, check, abort) => {
      const next = { ...snapshot, rows: [...snapshot.rows, ...rows] };
      // Each replacement corresponds to an existing signed row. Charge the
      // batch once, while retaining global row and byte caps on the full log.
      if (index !== signatures.length || next.rows.length > FORUM_SNAPSHOT_ROW_CAP ||
          forumSnapshotResponseBytes(principal, principal, at, next) > FORUM_SNAPSHOT_RESPONSE_BYTE_CAP ||
          forumOwnerQuotaExceeded({ rows }, principal, snapshot.history.accounts.length)) throw Error("Invalid rotation batch");
      await checkSnapshot(next, principal, writerKey, at, clock, true);
      check();
      return source.append(expected, rows, check, abort);
    },
  });
  if (result === "conflict" || index !== signatures.length) throw Error("Rotation changed");
  guard();
  const after = result === "complete" ? snapshot : (await source.read(at, signal)).snapshot;
  await checkSnapshot(after, principal, writerKey, at, clock, true);
  guard();
  return result;
}

export async function handleForumRotation(request: Request, input: Source) {
  const reply = (status: number, body: unknown) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.method !== "POST" || !matchesBrowserOrigin(request, new URL(input.origin)) ||
      request.headers.has("authorization") || request.headers.get("content-type") !== "application/json")
    return reply(403, null);
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  try {
    const session = await input.authenticate(request);
    if (!session) return reply(403, null);
    const body = await readBoundedIdentityJson(new Response(request.body), 160 * 1024, signal);
    if (!body || typeof body !== "object" || !("principal" in body) || typeof body.principal !== "string")
      return reply(400, null);
    const principal = body.principal, writerKey = session.key;
    if ("signatures" in body) {
      if (!Array.isArray(body.signatures) || body.signatures.length > FORUM_SNAPSHOT_ROW_CAP ||
          body.signatures.some(sig => typeof sig !== "string" || sig.length !== 128) ||
          !("issuedAt" in body) || typeof body.issuedAt !== "number") return reply(400, null);
      await publishSquadForumAuthorityResign({ source: input.source, principal, writerKey,
        issuedAt: body.issuedAt, signatures: body.signatures, signal, clock });
      return reply(200, { complete: true });
    }
    const at = clock();
    const { snapshot } = await input.source.read(at, signal);
    await checkSnapshot(snapshot, principal, writerKey, at, clock, false);
    const account = snapshot.history.accounts.find(a => a.principal === principal);
    if (!account || snapshot.rows.length > FORUM_SNAPSHOT_ROW_CAP) return reply(409, null);
    // Return only this signer's rows and rotation chain for independent local planning.
    const view: ForumAuthoritySnapshot = {
      completeThrough: at, rows: snapshot.rows.filter(row => owned(row, principal)),
      history: { completeThrough: at, links: [], accounts: [
        { principal, rotations: account.rotations, genesisEpubBindings: [], revocations: [] },
      ] },
    };
    return reply(200, view);
  } catch {
    return reply(409, { error: "rotation-incomplete" });
  }
}
