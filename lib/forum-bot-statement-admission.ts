import { roomAuthorityDiagnosticsBlock, roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import { getProductionForumAuthority, type ForumAuthorityConfig, type ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { readForumOwnerChainFloor } from "./identity/forum-owner-chain-floor";
import { resolveForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor-resolve";
import { parseForumAuthority, type ParsedAuthority } from "./identity/forum-authority-records";
import { isForumObjectId, sameEmbeddedPrincipal } from "./identity/forum-check";
import { verifyForumAuthorityRowAtEdge } from "./identity/forum-authority-sign";
import { forumRowEdgeContext } from "./identity/forum-edge-verify";
import { matchesBrowserOrigin } from "./request-origin";
import { parseForumUpdateProof, verifyForumUpdate, type VerifiedForumUpdate } from "./forum-plane-update";
import { ArtifactRefusal } from "./squad-artifact";
import { parseSignedPreview, verifyPreviewDraft, type SignedPreview } from "./squad-preview";
import { parseSignedBriefDraft, verifyBriefDraft, type SignedBriefDraft } from "./squad-brief";
import { parseSignedWorkbook, verifyWorkbookDraft, type SignedWorkbook } from "./squad-workbook";
import { RecordConflict } from "./record-store";
export type BotStatementSource = Readonly<{
  /** A provisioned primary snapshot and its opaque concurrency fence. Never Gun. */
  read(at: number, signal: AbortSignal): Promise<{ snapshot: ForumAuthoritySnapshot; fence: string }>;
  /** Atomically retain the rows only if ALL history/ACL inputs still match fence.
   * Must not mint enrollment, discard history, or restamp imported completeness. */
  append(fence: string, rows: ForumAuthoritySnapshot["rows"], guard: () => void, signal: AbortSignal): Promise<boolean>;
}>;
export type PlaneForumUpdateAuthority = Readonly<{
  tenant: string;
  roster: Readonly<Record<string, string>>;
  /** Retain the signed update and its ACL rows under both authorities' commit
   * fences. A fresh Plane read followed by a generic append cannot implement
   * this contract. Recheck current delivery, session, principal and pause
   * before committing. Deduplicate by delivery and sequence; reject conflicts. */
  commit(input: {
    aclFence: string; update: VerifiedForumUpdate; rows: ForumAuthoritySnapshot["rows"];
    guard: () => void; signal: AbortSignal;
  }): Promise<"committed" | "refused" | "conflict">;
}>;

/** Additive provider interface. Deployment must explicitly supply its atomic
 * source; no missing provider falls back to the legacy assignment journal.
 */
type SaveDraft<T> = (draft: T, update: VerifiedForumUpdate, signal: AbortSignal,
  authorize: () => Promise<boolean>) => Promise<void>;

export function createBotStatementAdmission(input: { origin: string; config: ForumAuthorityConfig;
  authenticate(request: Request): Promise<{ key: string } | null>; source: BotStatementSource; clock?: () => number; objectKind?: "stmt" | "room";
  planeUpdates?: PlaneForumUpdateAuthority;
  saveBrief?: SaveDraft<SignedBriefDraft>;
  saveWorkbook?: SaveDraft<SignedWorkbook>;
  savePreview?: SaveDraft<SignedPreview>;
}) {
  const objectKind = input.objectKind ?? "stmt";
  const origin = new URL(input.origin), config = structuredClone(input.config);
  if (origin.origin !== input.origin || origin.protocol !== "https:") throw Error("HTTPS statement origin required");
  const { authenticate, source, planeUpdates } = input;
  const roster = planeUpdates ? { ...planeUpdates.roster } : {};
  const planePrincipals = new Set(Object.values(roster));
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const reply = (status: number) => Response.json({ ok: status === 200 }, { status, headers: { "Cache-Control": "no-store" } });
  const readers = new Map<string, number>(); let active = 0;
  return async (request: Request, path: "statements" | "plane-update" | "plane-brief" | "plane-workbook" | "plane-preview" = "statements") => {
    const artifact = path === "plane-brief" ? "brief" : path === "plane-workbook" ? "workbook" : path === "plane-preview" ? "preview" : null;
    const isUpdate = path === "plane-update" || artifact !== null;
    if (isUpdate && (!planeUpdates || objectKind !== "stmt" ||
        (artifact === "brief" && !input.saveBrief) || (artifact === "workbook" && !input.saveWorkbook) ||
        (artifact === "preview" && !input.savePreview))) return reply(503);
    let reserved: string | null = null;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), artifact ? 6000 : 1500);
    const signal = AbortSignal.any([request.signal, deadline.signal]);
    const bounded = <T>(operation: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
      const abort = () => reject(new Error("Statement admission timed out"));
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
    try {
      if (request.method !== "POST" || !matchesBrowserOrigin(request, origin) ||
          request.headers.get("content-type")?.split(";")[0] !== "application/json" || !request.body) return reply(403);
      const at = clock(), session = await bounded(authenticate(request)); if (!session) return reply(403);
      if (active >= 16 || (readers.get(session.key) ?? 0) >= 2) return reply(429);
      reserved = session.key; active++; readers.set(reserved, (readers.get(reserved) ?? 0) + 1);
      const reader = request.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
      let timedOut = false; const timer = setTimeout(() => { timedOut = true; void reader.cancel().catch(() => {}); }, 800);
      try { for (;;) { request.signal.throwIfAborted(); const part = await reader.read(); if (part.done) break;
        size += part.value.length; if (size > 65536) { await reader.cancel(); return reply(413); } chunks.push(part.value); }
      } finally { clearTimeout(timer); reader.releaseLock(); }
      if (timedOut || clock() !== at) return reply(409);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const keys = ["evaluatedAt", "forumId", "owner", "rows", "version", ...(isUpdate ? ["update"] : []), ...(artifact ? [artifact] : [])]
        .sort((left, right) => left.localeCompare(right, "en")).join();
      if (!body || Object.keys(body).sort((left, right) => left.localeCompare(right, "en")).join() !== keys || body.version !== 1 ||
          typeof body.forumId !== "string" || typeof body.owner !== "string" || body.evaluatedAt !== at ||
          !Array.isArray(body.rows) || body.rows.length > 65) return reply(400);
      const forumId = body.forumId as string, owner = body.owner as string;
      const proof = isUpdate ? parseForumUpdateProof(body.update) : null;
      if (isUpdate && (!proof || body.rows.length === 0)) return reply(400);
      const brief = artifact === "brief" ? parseSignedBriefDraft(body.brief) : null;
      const workbook = artifact === "workbook" ? parseSignedWorkbook(body.workbook) : null;
      const preview = artifact === "preview" ? parseSignedPreview(body.preview) : null;
      if (artifact && !brief && !workbook && !preview) return reply(400);
      const held = await bounded(source.read(at, signal));
      if (typeof held.fence !== "string" || !held.fence || held.fence.length > 4096) return reply(503);
      const snapshot = structuredClone(held.snapshot);
      const responseSize = (value: ForumAuthoritySnapshot) => Buffer.byteLength(JSON.stringify({ version: 1,
        forumId, owner, evaluatedAt: at, snapshot: value }), "utf8");
      if (!Array.isArray(snapshot.rows) || snapshot.rows.length > 1024 || responseSize(snapshot) > 4 * 1024 * 1024) return reply(507);
      const authority = getProductionForumAuthority(config, clock), verified = await authority.refresh(snapshot, at);
      const principal = authority.graph.principalForKey(session.key, at);
      if (!verified.ok || roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot) || !principal ||
          authority.graph.ownerOf(forumId) !== owner ||
          !authority.graph.checkForumSee(forumId, principal, at).allowed || !authority.graph.checkPost(forumId, principal, at).allowed)
        return reply(403);
      if (body.rows.length === 0) return reply(roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot) ? 403 : 200); // Authenticated provider readiness; no mutation.
      if (!isUpdate && objectKind === "stmt" && planePrincipals.has(principal)) return reply(403);
      if (proof && roster[proof.botId] !== principal) return reply(403);
      const parsed = body.rows.map((row: any) => {
        if (!row || Object.keys(row).sort().join() !== "kind,record,soul") throw Error("Invalid authority envelope");
        const value = parseForumAuthority(row.kind, row.record);
        if (!value || value.soul !== row.soul || !(objectKind === "room" ? ["object", "see", "post"] : ["object", "see"]).includes(value.kind)) throw Error("Invalid statement authority");
        return value;
      });
      const objects = new Set(parsed.map((p: any) => p.row.object));
      if (objects.size !== 1) return reply(400);
      const object = [...objects][0];
      if (typeof object !== "string" || !isForumObjectId(object, objectKind) || !sameEmbeddedPrincipal(principal, object)) return reply(403);
      for (const p of parsed) {
        const row = p.row;
        if (row.owner !== principal || row.issuedAt > at) return reply(403);
        // This endpoint admits current bot writes, never retired-key history.
        // Verify retries without adding duplicate rows to a full snapshot.
        const key = authority.graph.writerKey(principal, row.issuedAt, at);
        if (!key) return reply(403);
        const edge = forumRowEdgeContext(snapshot, principal, at, key,
          await readForumOwnerChainFloor(resolveForumOwnerChainFloorStore(), principal));
        if (!verifyForumAuthorityRowAtEdge(p.kind, row, edge)) return reply(403);
        if ((p.kind === "see" || p.kind === "post") && (p.row.until > at + 3600 || (p.row.stated === 1 &&
            (!authority.graph.checkForumSee(forumId, p.row.accessor, at).allowed ||
             (p.kind === "post" && !authority.graph.checkPost(forumId, p.row.accessor, at).allowed))))) return reply(403);
      }
      let verifiedUpdate: VerifiedForumUpdate | null = null;
      if (proof && planeUpdates) {
        const objectRow = parsed.find((value: ParsedAuthority) => value.kind === "object");
        if (!objectRow || parsed.filter((value: ParsedAuthority) => value.kind === "object").length !== 1) return reply(400);
        const issuedAt = objectRow.row.issuedAt, writerKey = authority.graph.writerKey(principal, issuedAt, at);
        if (!writerKey) return reply(403);
        verifiedUpdate = await bounded(verifyForumUpdate(proof, {
          tenant: planeUpdates.tenant, forumId, principal, object, issuedAt, writerKey,
        }));
        if (!verifiedUpdate || (brief && !verifyBriefDraft(brief, verifiedUpdate, writerKey)) ||
            (workbook && !verifyWorkbookDraft(workbook, verifiedUpdate, writerKey)) ||
            (preview && !verifyPreviewDraft(preview, verifiedUpdate, writerKey))) return reply(403);
      }
      // Canonical signed meaning, not object key order or signature encoding,
      // identifies a retained row. Verify supplied signatures even on retries.
      const identity = (row: ParsedAuthority) => JSON.stringify([row.kind, row.soul, Buffer.from(row.bytes).toString("base64")]);
      const seen = new Set(snapshot.rows.map(row => {
        const value = parseForumAuthority(row.kind, row.record);
        if (!value) throw Error("Invalid retained authority"); return identity(value);
      }));
      const additions = body.rows.filter((_row: unknown, index: number) => {
        const key = identity(parsed[index]); if (seen.has(key)) return false; seen.add(key); return true;
      });
      // The same complete-history fence makes the aggregate check atomic.
      const nextSnapshot = { ...snapshot, rows: [...snapshot.rows, ...additions] };
      if (nextSnapshot.rows.length > 1024 || responseSize(nextSnapshot) > 4 * 1024 * 1024) return reply(507);
      // Partition half the store across enrolled principals, leaving room for
      // enrollment and thread ACL history. Rotation keeps the same principal;
      // expired/cancelled rows still consume its retained allocation.
      const principals = new Set(snapshot.history.accounts.map(account => account.principal));
      if (!principals.has(principal)) return reply(403);
      const rowQuota = Math.min(128, Math.floor(512 / principals.size));
      const byteQuota = Math.min(256 * 1024, Math.floor(2 * 1024 * 1024 / principals.size));
      const owned = nextSnapshot.rows.filter(envelope => {
        const value = parseForumAuthority(envelope.kind, envelope.record);
        return value && (value.kind === "object" || value.kind === "see" || value.kind === "post") &&
          value.row.owner === principal && (isForumObjectId(value.row.object, "room") || (value.kind !== "post" && isForumObjectId(value.row.object, "stmt")));
      });
      if (new Set(owned.filter(row => row.kind === "object" && isForumObjectId((row.record as { object: string }).object, "room")).map(row => row.soul)).size > 32) return reply(507);
      if (additions.length && (owned.length > rowQuota || Buffer.byteLength(JSON.stringify(owned), "utf8") > byteQuota)) return reply(507);
      const candidate = getProductionForumAuthority(config, clock);
      const result = await candidate.refresh(nextSnapshot, at);
      if (!result.ok || roomAuthorityDiagnosticsBlock(result.diagnostics, nextSnapshot, candidate.graph, object) || candidate.graph.ownerOf(object) !== principal) return reply(403);
      const guard = () => { signal.throwIfAborted(); if (clock() !== at) throw Error("Statement authority expired"); };
      guard();
      if (verifiedUpdate && planeUpdates) {
        const result = await bounded(planeUpdates.commit({
          aclFence: held.fence, update: verifiedUpdate, rows: structuredClone(additions), guard, signal,
        }));
        if (result !== "committed") return reply(result === "conflict" ? 409 : 403);
        if (artifact) {
          const authorize = async () => {
            const current = await bounded(authenticate(request));
            if (current?.key !== session.key) return false;
            const evaluatedAt = clock();
            const { snapshot } = await bounded(source.read(evaluatedAt, signal));
            if (!Array.isArray(snapshot.rows) || snapshot.rows.length > 1024) return false;
            const authority = getProductionForumAuthority(config, clock);
            const refreshed = await authority.refresh(snapshot, evaluatedAt);
            signal.throwIfAborted();
            const graph = authority.graph;
            return refreshed.ok && clock() === evaluatedAt && !roomAuthorityReadDiagnosticsBlock(refreshed.diagnostics, snapshot) &&
              graph.ownerOf(forumId) === owner && graph.principalForKey(current.key, evaluatedAt) === principal &&
              graph.checkForumSee(forumId, principal, evaluatedAt).allowed && graph.checkPost(forumId, principal, evaluatedAt).allowed;
          };
          if (brief && input.saveBrief) await bounded(input.saveBrief(brief, verifiedUpdate, signal, authorize));
          if (workbook && input.saveWorkbook) await bounded(input.saveWorkbook(workbook, verifiedUpdate, signal, authorize));
          if (preview && input.savePreview) await bounded(input.savePreview(preview, verifiedUpdate, signal, authorize));
        }
        return reply(200);
      }
      if (additions.length === 0) return reply(200);
      return reply(await bounded(source.append(held.fence, structuredClone(additions), guard, signal)) ? 200 : 409);
    } catch (error) {
      if (error instanceof ArtifactRefusal) return reply(error.status);
      if (error instanceof RecordConflict) return reply(409);
      return reply(503);
    } finally {
      clearTimeout(timer); deadline.abort();
      if (reserved !== null) { active--; const count = (readers.get(reserved) ?? 1) - 1; if (count) readers.set(reserved, count); else readers.delete(reserved); }
    }
  };
}
