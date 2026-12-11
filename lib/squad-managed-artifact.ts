import { createHash } from "node:crypto";
import { lengthPrefixed } from "sociacl-ids";
import { isForumObjectId, isSeaPubkey } from "./identity/forum-check";
import { verifyForumKeySignature } from "./identity/forum-key-signature";
import { refuseArtifact, type ArtifactAttribution } from "./squad-artifact";
import { applyBriefRevision, briefDigest } from "./squad-brief";
import { type LocalArtifact } from "./squad-local-artifact";
import { applyPreviewDraft } from "./squad-preview";
import type { ProjectTask, SquadProject } from "./squad-project";
import { applyInitialWorkbook } from "./squad-workbook";

type Publication = {
  version: 1; bot_id: string; forum_id: string; task_id: string; assignment_id: string;
  session_id: string; delivery_id: string; delegation_id: string; principal: string;
  artifact_kind: LocalArtifact["kind"]; digest: string;
};
export type ManagedArtifactPublication = Publication & { signature: string };

export const isManagedDeliveryId = (value: unknown): value is string => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) &&
  value !== "00000000-0000-0000-0000-000000000000";
export const isPublicationDigest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function parseManagedArtifactPublication(value: unknown): ManagedArtifactPublication | null {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).sort((left, right) => left.localeCompare(right, "en")).join() !==
        "artifact_kind,assignment_id,bot_id,delegation_id,delivery_id,digest,forum_id,principal,session_id,signature,task_id,version")
    return null;
  const fields = value as Partial<ManagedArtifactPublication>;
  if (fields.version !== 1 || !isManagedDeliveryId(fields.bot_id) || !isManagedDeliveryId(fields.task_id) ||
      !isManagedDeliveryId(fields.assignment_id) || !isManagedDeliveryId(fields.session_id) ||
      !isManagedDeliveryId(fields.delivery_id) || typeof fields.forum_id !== "string" ||
      !isForumObjectId(fields.forum_id, "forum") || typeof fields.principal !== "string" ||
      !isSeaPubkey(fields.principal) || !isPublicationDigest(fields.delegation_id) || !isPublicationDigest(fields.digest) ||
      (fields.artifact_kind !== "brief" && fields.artifact_kind !== "workbook" && fields.artifact_kind !== "preview") ||
      typeof fields.signature !== "string" || !/^[A-Za-z0-9_-]{128}$/.test(fields.signature)) return null;
  return fields as ManagedArtifactPublication;
}

export function managedArtifactDigest(taskRevision: number, artifact: LocalArtifact) {
  // Draft parsers normalize property order before hashing. The Plane signature
  // separately binds this digest to the tenant and exact delivery.
  return createHash("sha256").update(JSON.stringify([
    "s3rch-managed-squad-artifact-v1", taskRevision, artifact.kind, artifact.draft,
  ])).digest("hex");
}

export function managedArtifactPublicationBytes(tenant: string, publication: Publication) {
  const bytes = lengthPrefixed(["squad-plane-artifact-publication-v1", tenant, publication.bot_id,
    publication.forum_id, publication.task_id, publication.assignment_id, publication.session_id,
    publication.delivery_id, publication.delegation_id, publication.principal, publication.artifact_kind,
    publication.digest]);
  if (!bytes.ok) throw Error("Invalid managed artifact publication transcript");
  return bytes.value;
}

export function applyManagedArtifact(project: SquadProject, task: ProjectTask, taskRevision: number,
  artifact: LocalArtifact, publication: ManagedArtifactPublication, at: number) {
  if (publication.artifact_kind !== artifact.kind || publication.digest !== managedArtifactDigest(taskRevision, artifact) ||
      !verifyForumKeySignature(publication.principal, publication.signature,
        managedArtifactPublicationBytes(project.tenant, publication))) {
    return refuseArtifact(403, "artifact-signature");
  }
  const attribution: ArtifactAttribution = { author: publication.principal, createdAt: at,
    run: { taskId: publication.task_id, deliveryId: publication.delivery_id } };
  switch (artifact.kind) {
    case "brief": {
      const { taskId, artifactId, revisionId, base, markdown } = artifact.draft;
      const first = project.briefs?.find(brief => brief.taskId === taskId)?.revisions[0];
      if (base !== null || (first && first.id !== revisionId)) return refuseArtifact(409, "brief-initial-draft");
      return applyBriefRevision(project, { taskId, artifactId, revision: {
        ...attribution, id: revisionId, parent: base, markdown, sha256: briefDigest(markdown), sources: task.sources,
      } }).changed;
    }
    case "workbook":
      return applyInitialWorkbook(project, artifact.draft, task.sources, attribution);
    case "preview":
      return applyPreviewDraft(project, artifact.draft, attribution, publication.digest);
  }
}
