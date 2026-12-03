import { isSeaPubkey } from "./identity/forum-check";
import { applyBriefRevision, briefDigest, briefView, isBriefMarkdown, refuseBrief, type BriefAnnotation } from "./squad-brief";
import { isAssignedProjectContributor, projectUuid, type SquadProject } from "./squad-project";

export const briefReadAction = (action: unknown) => action === "brief-read" || action === "brief-export";
export const isBriefAction = (action: unknown) => briefReadAction(action) || action === "brief-revise" || action === "brief-review" || action === "brief-create" || action === "brief-final-config" || action === "brief-final-decision";
const exact = (body: Record<string, unknown>, fields: string) =>
  Object.keys(body).sort((left, right) => left.localeCompare(right, "en")).join() === fields;

function isBriefReviewKind(value: unknown): value is BriefAnnotation["kind"] {
  return value === "comment" || value === "shape-approve" || value === "shape-changes" ||
    value === "detail-approve" || value === "detail-changes" || value === "approve" || value === "request-changes";
}

export function handleBriefAction(body: Record<string, unknown>, project: SquadProject,
  actor: { principal: string; agent: boolean; at: number; delegationId?: string }, forumOwner: string, canContribute?: (principal: string) => boolean) {
  if (!projectUuid(body.taskId)) return refuseBrief(400, "brief-task");
  const task = project.tasks.find(row => row.id === body.taskId);
  if (!task) return refuseBrief(404, "brief-task");
  if (actor.agent) {
    if (!isAssignedProjectContributor(project, task, actor.principal, actor.delegationId)) return refuseBrief(404, "brief-task");
  }
  const brief = project.briefs?.find(row => row.taskId === task.id);
  if (briefReadAction(body.action)) {
    if (!exact(body, "action,forum,revisionId,taskId") || !(body.revisionId === null || projectUuid(body.revisionId)))
      return refuseBrief(400, "brief-revision");
    const view = briefView(brief, body.revisionId);
    if (body.action === "brief-export") {
      if (!body.revisionId || !view.brief) return refuseBrief(404, "brief-revision");
      const { id, selected } = view.brief;
      return { changed: false, download: { name: `brief-${id}-${selected.id}.md`, bytes: selected.markdown, contentType: "text/markdown; charset=utf-8" } };
    }
    return { changed: false, view };
  }

  if (actor.agent) return refuseBrief(403, "brief-editor");
  if (body.action === "brief-create") {
    if (actor.principal !== task.owner && actor.principal !== forumOwner) return refuseBrief(403, "brief-editor");
    if (!exact(body, "action,artifactId,forum,markdown,revisionId,taskId") ||
        !projectUuid(body.artifactId) || !projectUuid(body.revisionId) || !isBriefMarkdown(body.markdown))
      return refuseBrief(400, "brief-fields");
    if (brief && brief.revisions[0]?.id !== body.revisionId) return refuseBrief(409, "brief-initial-draft");
    const result = applyBriefRevision(project, { artifactId: body.artifactId, taskId: task.id,
      revision: { id: body.revisionId, parent: null, author: actor.principal, createdAt: actor.at,
        markdown: body.markdown, sha256: briefDigest(body.markdown), sources: task.sources, run: null },
    });
    return { changed: result.changed, view: briefView(result.brief, body.revisionId) };
  }
  if (!brief) return refuseBrief(404, "brief");
  if (body.action === "brief-final-config" || body.action === "brief-final-decision") {
    if (!projectUuid(body.revisionId) || brief.revisions.at(-1)?.id !== body.revisionId)
      return refuseBrief(409, "brief-current-revision");
    const existing = brief.finalReviews?.[body.revisionId];
    if (body.action === "brief-final-config") {
      if (actor.principal !== task.owner && actor.principal !== forumOwner) return refuseBrief(403, "brief-editor");
      if (!exact(body, "action,forum,mode,reviewer,revisionId,taskId") ||
          typeof body.reviewer !== "string" || !isSeaPubkey(body.reviewer) ||
          (body.mode !== "notice" && body.mode !== "approval")) return refuseBrief(400, "brief-final-review");
      if (!canContribute?.(body.reviewer)) return refuseBrief(403, "brief-reviewer");
      if (existing?.mode === body.mode && existing.reviewer === body.reviewer)
        return { changed: false, view: briefView(brief, body.revisionId) };
      if (existing?.requestedAt !== undefined ||
          brief.annotations.some(note => note.revision === body.revisionId && note.kind === "approve"))
        return refuseBrief(409, "brief-draft-already-approved");
      (brief.finalReviews ??= {})[body.revisionId] = { reviewer: body.reviewer, mode: body.mode };
    } else {
      if (!exact(body, "action,decision,forum,revisionId,taskId") ||
          (body.decision !== "approved" && body.decision !== "changes-requested"))
        return refuseBrief(400, "brief-final-decision");
      if (existing?.mode !== "approval" || existing.reviewer !== actor.principal || existing.requestedAt === undefined)
        return refuseBrief(403, "brief-final-reviewer");
      const previous = existing.decisions?.[0];
      if (previous) {
        if (previous.kind !== body.decision) return refuseBrief(409, "brief-final-decision");
        return { changed: false, view: briefView(brief, body.revisionId) };
      }
      existing.decisions = [{ kind: body.decision, at: actor.at }];
    }
    return { changed: true, view: briefView(brief, body.revisionId) };
  }
  if (body.action === "brief-revise") {
    if (actor.principal !== task.owner && actor.principal !== forumOwner) return refuseBrief(403, "brief-editor");
    if (!exact(body, "action,base,forum,markdown,revisionId,taskId") || !projectUuid(body.base) ||
        !projectUuid(body.revisionId) || !isBriefMarkdown(body.markdown)) return refuseBrief(400, "brief-fields");
    const base = brief.revisions.find(row => row.id === body.base);
    if (!base) return refuseBrief(409, "brief-base");
    const result = applyBriefRevision(project, { artifactId: brief.id, taskId: task.id,
      revision: { id: body.revisionId, parent: base.id, author: actor.principal, createdAt: actor.at,
        markdown: body.markdown, sha256: briefDigest(body.markdown), sources: base.sources, run: null },
    });
    return { changed: result.changed, view: briefView(brief, body.revisionId) };
  }

  if (!exact(body, "action,forum,id,kind,lines,revisionId,taskId,text") || !projectUuid(body.id) ||
      !projectUuid(body.revisionId) || !isBriefReviewKind(body.kind) ||
      typeof body.text !== "string" || body.text.length > 1000 || ((body.kind === "comment" || body.kind.endsWith("changes")) && !body.text.trim()) ||
      body.text.includes("\0")) return refuseBrief(400, "brief-review");
  const selected = brief.revisions.find(row => row.id === body.revisionId);
  if (!selected) return refuseBrief(404, "brief-revision");
  const total = selected.markdown.split("\n").length;
  let lines: [number, number] | null = null;
  if (body.lines !== null) {
    if (!Array.isArray(body.lines) || body.lines.length !== 2 || !body.lines.every(Number.isSafeInteger) ||
        body.lines[0] < 1 || body.lines[1] > total || body.lines[0] > body.lines[1]) return refuseBrief(400, "brief-lines");
    lines = [body.lines[0], body.lines[1]];
  }
  const prior = brief.annotations.find(note => note.id === body.id);
  const note: BriefAnnotation = { id: body.id, revision: selected.id, author: actor.principal, createdAt: actor.at,
    kind: body.kind, lines, text: body.text };
  if (prior) {
    if (JSON.stringify(prior) !== JSON.stringify({ ...note, createdAt: prior.createdAt })) return refuseBrief(409, "brief-retry");
    return { changed: false, view: briefView(brief, selected.id) };
  }
  if (body.kind !== "comment") {
    if (selected.id !== brief.revisions.at(-1)?.id) return refuseBrief(409, "brief-current-revision");
    if ((body.kind === "approve" || body.kind.endsWith("-approve")) &&
        actor.principal !== task.owner && actor.principal !== forumOwner) return refuseBrief(403, "brief-reviewer");
    const decisions = brief.annotations.filter(entry => entry.revision === selected.id);
    const shape = decisions.findLast(entry => entry.kind === "shape-approve" || entry.kind === "shape-changes");
    const detail = decisions.findLast(entry =>
      (entry.kind === "detail-approve" || entry.kind === "detail-changes" || entry.kind === "request-changes") &&
      shape !== undefined && decisions.indexOf(entry) > decisions.indexOf(shape));
    if ((body.kind === "approve" || body.kind.startsWith("detail-")) && shape?.kind !== "shape-approve")
      return refuseBrief(409, "brief-shape-review-required");
    if (body.kind === "approve" && detail?.kind !== "detail-approve")
      return refuseBrief(409, "brief-detail-review-required");
    if (decisions.some(entry => entry.kind === "approve")) return refuseBrief(409, "brief-draft-already-approved");
    const finalReview = brief.finalReviews?.[selected.id];
    if (body.kind === "approve" && finalReview && !canContribute?.(finalReview.reviewer))
      return refuseBrief(403, "brief-reviewer");
  }
  if (brief.annotations.length >= 80) return refuseBrief(409, "brief-capacity");
  brief.annotations.push(note);
  const finalReview = brief.finalReviews?.[selected.id];
  if (note.kind === "approve" && finalReview && finalReview.requestedAt === undefined) finalReview.requestedAt = actor.at;
  return { changed: true, view: briefView(brief, selected.id) };
}
