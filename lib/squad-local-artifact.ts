import { createHash } from "node:crypto";
import { verifyForumKeySignature } from "./identity/forum-key-signature";
import { refuseArtifact, type ArtifactAttribution } from "./squad-artifact";
import { applyBriefRevision, briefDigest, parseBriefDraft } from "./squad-brief";
import { applyPreviewDraft, parsePreviewDraft } from "./squad-preview";
import { currentProjectDelivery, latestProjectDelegation, type SquadProject } from "./squad-project";
import { applyInitialWorkbook, parseWorkbookDraft } from "./squad-workbook";

export function parseLocalSquadArtifact(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !("kind" in value) || !("draft" in value) || Object.keys(value).length !== 2) return null;
  switch (value.kind) {
    case "brief": {
      const draft = parseBriefDraft(value.draft);
      return draft && { kind: value.kind, draft } as const;
    }
    case "workbook": {
      const draft = parseWorkbookDraft(value.draft);
      return draft && { kind: value.kind, draft } as const;
    }
    case "preview": {
      const draft = parsePreviewDraft(value.draft);
      return draft && { kind: value.kind, draft } as const;
    }
    default: return null;
  }
}

export type LocalArtifact = NonNullable<ReturnType<typeof parseLocalSquadArtifact>>;
type Scope = { origin: string; forum: string; delegationId: string; taskRevision: number };

export function localSquadArtifactBytes(scope: Scope, artifact: LocalArtifact) {
  return new TextEncoder().encode(JSON.stringify(["s3rch-local-squad-artifact-v1", scope.origin,
    scope.forum, scope.delegationId, scope.taskRevision, artifact.kind, artifact.draft]));
}

export function applyLocalSquadArtifact(project: SquadProject, scope: Scope, artifact: LocalArtifact,
  signature: string, agent: string, at: number) {
  const { taskId, artifactId, revisionId } = artifact.draft;
  const task = project.tasks.find(row => row.id === taskId);
  if (!task || task.owner !== agent || (task.status !== "assigned" && task.status !== "active"))
    return refuseArtifact(404, "artifact-task");
  if (task.revision !== scope.taskRevision) return refuseArtifact(409, "revision");
  if (currentProjectDelivery(project, task) || latestProjectDelegation(project, taskId)?.status === "pending")
    return refuseArtifact(409, "managed-delivery");
  const bytes = localSquadArtifactBytes(scope, artifact);
  if (!verifyForumKeySignature(agent, signature, bytes)) return refuseArtifact(403, "artifact-signature");
  const localSubmission = createHash("sha256").update(bytes).digest("hex");
  const attribution: ArtifactAttribution = { author: agent, createdAt: at, run: null, localSubmission };
  switch (artifact.kind) {
    case "brief": {
      const { base, markdown } = artifact.draft;
      return applyBriefRevision(project, {
        taskId, artifactId, revision: {
          ...attribution, id: revisionId, parent: base, markdown, sha256: briefDigest(markdown), sources: task.sources,
        },
      }).changed;
    }
    case "workbook":
      return applyInitialWorkbook(project, artifact.draft, task.sources, attribution);
    case "preview":
      return applyPreviewDraft(project, artifact.draft, attribution, localSubmission);
  }
}
