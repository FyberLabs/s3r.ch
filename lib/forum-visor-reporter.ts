import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { signForumBytes } from "sociacl-ids/forum-signatures";
import { getProductionForumAuthority, type ForumAuthorityConfig } from "./identity/forum-authority-runtime";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { isForumObjectId, isSeaPubkey } from "./identity/forum-check";
import type { SeaPair } from "./identity/sea";
import { createHttpForumAuthorityReader } from "./forum-authority-http";
import { createBotAuthorityRefresh, currentBotReportReaders } from "./forum-bot-runtime";
import { privateBotDirectory, readPrivateBotFile } from "./forum-bot-local-access";
import { createBotSession } from "./forum-bot-session";
import { buildForumStatement } from "./forum-squad";
import { signForumRecord } from "./forum-sign";
import { toGunNode } from "./feed-types";
import { VISOR_FORUM_STATUS_TEXT, type VerifiedForumUpdate } from "./forum-plane-update";
import { encodeBotMessage } from "./forum-bot-protocol";
import { readBoundedIdentityJson } from "./identity/bounded-json";
import { parseLocalSquadArtifact, type LocalArtifact } from "./squad-local-artifact";
import { isManagedDeliveryId, isPublicationDigest, managedArtifactDigest,
  managedArtifactPublicationBytes, type ManagedArtifactPublication } from "./squad-managed-artifact";

import { briefDraftTranscript } from "./squad-brief";
import { workbookDraftTranscript } from "./squad-workbook";
import { previewDraftTranscript } from "./squad-preview";

type Report = {
  tenant: string; botId: string; assignmentId: string; sessionId: string; taskId: string;
  deliveryId: string; forumId: string; principal: string; status: keyof typeof VISOR_FORUM_STATUS_TEXT;
};
type ReportRequest = { report: Report; artifact: LocalArtifact | null };
type ArtifactResult = { version: 1; taskId: string; artifactId: string; revisionId: string };
type Config = {
  version: 1; tenant: string; botId: string; forumId: string; principal: string; owner: string;
  origin: string; peer: string; pairFile: string; stateDirectory: string; readers: string[];
  authority: ForumAuthorityConfig;
};

export function parseVisorForumReport(value: unknown): Report | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Partial<Report>;
  if (Object.keys(r).length !== 9 || !isManagedDeliveryId(r.tenant) || !isManagedDeliveryId(r.botId) || !isManagedDeliveryId(r.assignmentId) ||
      !isManagedDeliveryId(r.sessionId) || !isManagedDeliveryId(r.taskId) || !isManagedDeliveryId(r.deliveryId) ||
      typeof r.forumId !== "string" || !isForumObjectId(r.forumId, "forum") ||
      typeof r.principal !== "string" || !isSeaPubkey(r.principal) ||
      (r.status !== "completed" && r.status !== "failed")) return null;
  return r as Report;
}

export function parseVisorReporterRequest(value: unknown): ReportRequest | null {
  const legacy = parseVisorForumReport(value);
  if (legacy) return { report: legacy, artifact: null };
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !("version" in value) || value.version !== 1 || !("report" in value) || !("artifact" in value) ||
      Object.keys(value).length !== 3) return null;
  const report = parseVisorForumReport(value.report);
  const artifact = parseLocalSquadArtifact(value.artifact);
  if (artifact?.kind === "brief" && artifact.draft.base !== null) return null;
  return report?.status === "completed" && artifact ? { report, artifact } : null;
}

export function forumReportStatementAdmissionBody(at: number, forumId: string, owner: string,
  envelope: { rows: unknown[]; update: unknown }, artifact: LocalArtifact | null, artifactFields: object = {}) {
  const body: Record<string, unknown> = { version: 1, forumId, owner, evaluatedAt: at, rows: envelope.rows };
  if (artifact) Object.assign(body, { update: envelope.update, ...artifactFields });
  return body;
}

function openReportSignatureJournal(db: DatabaseSync, sign: (bytes: Uint8Array) => string,
  table: "artifact_reports" | "managed_artifact_reports") {
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    delivery TEXT NOT NULL, kind TEXT NOT NULL, digest TEXT NOT NULL, signature TEXT NOT NULL,
    PRIMARY KEY(delivery, kind)
  )`);
  const read = db.prepare(`SELECT digest,signature FROM ${table} WHERE delivery=? AND kind=?`);
  const insert = db.prepare(`INSERT INTO ${table}(delivery,kind,digest,signature) VALUES(?,?,?,?)`);
  return (delivery: string, kind: LocalArtifact["kind"], bytes: Uint8Array) => {
    const digest = createHash("sha256").update(bytes).digest("hex");
    const prior = read.get(delivery, kind);
    if (prior) {
      if (prior.digest !== digest) throw Error("Forum artifact delivery changed");
      return String(prior.signature);
    }
    const signature = sign(bytes);
    insert.run(delivery, kind, digest, signature);
    return signature;
  };
}

function artifactTranscript(artifact: LocalArtifact, update: VerifiedForumUpdate) {
  switch (artifact.kind) {
    case "brief": return briefDraftTranscript(update, artifact.draft);
    case "workbook": return workbookDraftTranscript(update, artifact.draft);
    case "preview": return previewDraftTranscript(update, artifact.draft);
  }
}

// Kept for the signed terminal-update protocol and its retained SQLite state.
export function openArtifactSignatures(db: DatabaseSync, sign: (bytes: Uint8Array) => string) {
  const journal = openReportSignatureJournal(db, sign, "artifact_reports");
  return (artifact: LocalArtifact, update: VerifiedForumUpdate) => {
    if (update.status !== "completed") throw Error("Artifact delivery did not complete");
    const signature = journal(update.deliveryId, artifact.kind, artifactTranscript(artifact, update));
    return { ...artifact.draft, signature };
  };
}

async function publishVisorArtifact(report: Report, artifact: LocalArtifact, send: typeof fetch,
  sign: ReturnType<typeof openReportSignatureJournal>, signal: AbortSignal): Promise<ArtifactResult> {
  if (report.status !== "completed") throw Error("Artifact delivery did not complete");
  const { taskId, artifactId, revisionId } = artifact.draft;
  const forum = report.forumId;
  const endpoint = "/forums/" + encodeURIComponent(forum) + "/project";
  const post = async (body: object): Promise<Record<string, unknown>> => {
    signal.throwIfAborted();
    const response = await send(endpoint, { method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ forum, ...body }) });
    if (!response.ok) {
      await response.body?.cancel();
      throw Error("Managed Squad publication refused");
    }
    const value = await readBoundedIdentityJson(response, 1024, signal);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid managed Squad publication reply");
    return value as Record<string, unknown>;
  };

  const context = await post({ action: "managed-artifact-context", taskId, planeTaskId: report.taskId });
  const { delegationId, taskRevision } = context;
  if (Object.keys(context).sort((left, right) => left.localeCompare(right, "en")).join() !== "delegationId,taskRevision" || !isPublicationDigest(delegationId) ||
      typeof taskRevision !== "number" || !Number.isSafeInteger(taskRevision) || taskRevision < 0)
    throw Error("Invalid managed Squad assignment");
  const unsigned: Omit<ManagedArtifactPublication, "signature"> = {
    version: 1, bot_id: report.botId, forum_id: forum, task_id: report.taskId, assignment_id: report.assignmentId,
    session_id: report.sessionId, delivery_id: report.deliveryId, delegation_id: delegationId,
    principal: report.principal, artifact_kind: artifact.kind, digest: managedArtifactDigest(taskRevision, artifact),
  };
  const publication = { ...unsigned, signature: sign(report.deliveryId, artifact.kind, managedArtifactPublicationBytes(report.tenant, unsigned)) };
  const outcome = await post({ action: "managed-artifact", artifact, taskRevision, publication });
  if (Object.keys(outcome).sort((left, right) => left.localeCompare(right, "en")).join() !== "artifactId,revisionId,taskId,version" || outcome.version !== 1 ||
      outcome.taskId !== taskId || outcome.artifactId !== artifactId || outcome.revisionId !== revisionId)
    throw Error("Managed Squad publication reply differs");
  return { version: 1, taskId, artifactId, revisionId };
}

export function openVisorForumReporter(configFile: string, send: typeof fetch = fetch,
  routes?: { authUrl: string; forumsUrl: string }) {
  const c = JSON.parse(readPrivateBotFile(configFile, 24576).toString("utf8")) as Config;
  if (!c || c.version !== 1 || !isManagedDeliveryId(c.tenant) || !isManagedDeliveryId(c.botId) ||
      !isForumObjectId(c.forumId, "forum") || !isSeaPubkey(c.owner) || !isSeaPubkey(c.principal) ||
      !Array.isArray(c.readers) || c.readers.length > 63 || !c.readers.every(isSeaPubkey)) {
    throw Error("Invalid Visor forum reporter configuration");
  }
  privateBotDirectory(c.stateDirectory);
  const pair = JSON.parse(readPrivateBotFile(c.pairFile, 8192).toString("utf8")) as SeaPair;
  if (!pair || !isSeaPubkey(pair.pub) || typeof pair.priv !== "string") throw Error("Forum signer binding differs");
  const peer = new URL(c.peer);
  if (peer.protocol !== "https:" || peer.username || peer.password || peer.search || peer.hash) {
    throw Error("An explicit HTTPS Gun peer is required");
  }
  const session = createBotSession({ authUrl: routes?.authUrl, forumsUrl: routes?.forumsUrl, origin: c.origin, pair, fetch: send, timeoutMs: 8500 });
  const authority = getProductionForumAuthority(c.authority);
  const reader = createHttpForumAuthorityReader({ endpoint: "/forums/authority",
    squad: { forumId: c.forumId, owner: c.owner, label: "Visor forum" }, fetch: session.fetch });
  const refresh = createBotAuthorityRefresh({ authority, reader, signIn: session.signIn,
    forum: c.forumId, owner: c.owner, principal: c.principal, key: pair.pub });
  const Gun = createRequire(import.meta.url)("gun");
  let gun: ReturnType<typeof Gun>;

  const db = new DatabaseSync(join(c.stateDirectory, "visor-reports.sqlite"), { timeout: 1000 });
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS reports (delivery TEXT PRIMARY KEY, binding TEXT NOT NULL, envelope TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0)");
  const sign = (bytes: Uint8Array) => {
    const signature = signForumBytes(bytes, pair);
    if (!signature) throw Error("Invalid Visor artifact signing key");
    return signature;
  };
  const signArtifact = openReportSignatureJournal(db, sign, "managed_artifact_reports");
  const signRow = (kind: AuthorityKind, fields: object) => {
    const record = { ...fields, sig: "pending" };
    const parsed = parseForumAuthority(kind, record);
    if (!parsed) throw Error("Invalid forum report grant");
    record.sig = signForumAuthorityRow(kind, record, Buffer.from(pair.priv, "base64url"), pair.pub);
    return { kind, soul: parsed.soul, record };
  };
  let busy = false;

  return {
    socket: join(c.stateDirectory, "reporter.sock"),
    async report(value: unknown, stopped: AbortSignal): Promise<ArtifactResult | undefined> {
      const request = parseVisorReporterRequest(value);
      if (busy || !request || request.report.tenant !== c.tenant || request.report.forumId !== c.forumId ||
          request.report.botId !== c.botId || request.report.principal !== c.principal)
        throw Error("Forum report binding differs");
      const { report: r, artifact } = request;
      busy = true;
      try {
        if (artifact) {
          const signal = AbortSignal.any([stopped, AbortSignal.timeout(9500)]);
          if (pair.pub !== r.principal || !await session.signIn(signal)) throw Error("Contributor sign-in unavailable");
          return await publishVisorArtifact(r, artifact, session.fetch, signArtifact, signal);
        }
        const binding = JSON.stringify([r.tenant, r.forumId, r.botId, r.assignmentId, r.sessionId, r.taskId, r.status]);
        const prior = db.prepare("SELECT binding,envelope,sent FROM reports WHERE delivery=?").get(r.deliveryId);
        if (prior && prior.binding !== binding) throw Error("Forum report delivery changed");
        if (prior?.sent === 1) return;
        stopped.throwIfAborted();
        if (!await refresh(true)) throw Error("Forum authority unavailable");
        const at = Math.floor(Date.now() / 1000);
        let envelope = prior ? JSON.parse(String(prior.envelope)) : null;
        if (!envelope) {
          const count = db.prepare("SELECT COUNT(*) AS total FROM reports").get();
          if (Number(count?.total) >= 4096) throw Error("Forum report capacity reached");
          const item = buildForumStatement({ forumId: c.forumId, author: c.principal, now: at,
            entropy: createHash("sha256").update(JSON.stringify([binding, r.deliveryId])).digest("hex").slice(0, 32),
            body: encodeBotMessage(["update", c.tenant, r.taskId, VISOR_FORUM_STATUS_TEXT[r.status]]) });
          if (!item) throw Error("Invalid outgoing forum report");
          const data = toGunNode(item), sig = await signForumRecord(data, pair);
          if (!sig) throw Error("Forum report signing failed");
          const rows = [signRow("object", { object: item.id, owner: c.principal, issuedAt: at }),
            ...currentBotReportReaders(authority.graph, c.forumId, c.principal, [...new Set(c.readers)], at)
              .map(accessor => signRow("see", { object: item.id, owner: c.principal, accessor, from: at,
                until: at + 3600, stated: 1, hamState: at, issuedAt: at }))];
          envelope = { node: { ...data, sig }, rows };
          db.prepare("INSERT INTO reports(delivery,binding,envelope) VALUES(?,?,?)")
            .run(r.deliveryId, binding, JSON.stringify(envelope));
        }

        stopped.throwIfAborted();
        const signal = AbortSignal.any([stopped, AbortSignal.timeout(1500)]);
        const response = await session.fetch("/forums/statement", { method: "POST", signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(forumReportStatementAdmissionBody(at, c.forumId, c.owner, envelope, null)) });
        if (!response.ok) {
          await response.body?.cancel();
          throw Error("Forum report admission unavailable");
        }
        const outcome = await readBoundedIdentityJson(response, 1024, signal) as { ok?: unknown } | null;
        if (outcome?.ok !== true) throw Error("Forum report admission refused");
        stopped.throwIfAborted();
        gun ??= Gun({ peers: [peer.href], radisk: false, localStorage: false, axe: false });
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("Forum report acknowledgment unavailable")), 1000);
          gun.get("s3rch").get("items").get(envelope.node.id).put(envelope.node, (ack: { err?: unknown }) => {
            clearTimeout(timer);
            if (ack?.err) reject(Error("Forum report transport refused")); else resolve();
          });
        });
        db.prepare("UPDATE reports SET sent=1 WHERE delivery=?").run(r.deliveryId);
      } finally {
        busy = false;
      }
    },
  };
}
