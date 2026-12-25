import { hasExactFields } from "./identity/exact-fields";
import { StatementSourceConflict } from "./acl-graph-source-server";
import { readBoundedIdentityJson } from "./identity/bounded-json";
import { authenticateAgentRequest } from "./identity/site-agent-session-server";
import { getProductionForumAuthority, type ForumAuthorityGraph, type ForumAuthoritySnapshot, type ForumAuthorityConfig } from "./identity/forum-authority-runtime";
import { isSeaPubkey } from "./identity/forum-check";
import { matchesBrowserOrigin, matchesRequestOrigin } from "./request-origin";
import { roomAuthorityReadDiagnosticsBlock } from "./room-authority-diagnostics";
import { RecordConflict } from "./record-store";
import { isProjectStage } from "./squad-project-stages";
import type { BotStatementSource } from "./forum-bot-statement-admission";
import { applyManagedArtifact, isPublicationDigest, parseManagedArtifactPublication } from "./squad-managed-artifact";
import { ArtifactRefusal } from "./squad-artifact";
import { LOCAL_SQUAD_ARTIFACT_SCOPES, SQUAD_AGENT_SCOPE } from "./squad-agent-enrollment";
import { squadAgentNoncePrefix } from "./squad-agent-scope";
import { applyLocalSquadArtifact, parseLocalSquadArtifact } from "./squad-local-artifact";
import { handlePreviewAction, previewReadAction } from "./squad-preview";
import { handleWorkbookAction, isWorkbookAction, workbookReadAction } from "./squad-workbook";
import { briefReadAction, handleBriefAction, isBriefAction } from "./squad-brief-editor";
import type { LiveSquadSpec } from "./squad-view";
import { parseSquadPlaneCommand, type createSquadPlaneForum } from "./squad-plane-forum";
import {
  agentProjectDelivery, currentProjectDelivery, isAssignedProjectContributor, isProjectLabel, latestProjectDelegation,
  projectBoard, projectBranch, projectDigest, projectUuid, validTaskDependencies,
  type createSquadProjectStore, type ProjectDelegation, type ProjectTask, type SquadProject,
} from "./squad-project";

type Agent = { agent: string; principal: string; delegationId: string };
type Actor = { principal: string; graph: ForumAuthorityGraph; at: number; agent: boolean; delegationId?: string };
const artifactReadAction = (action: unknown) => briefReadAction(action) || workbookReadAction(action) || previewReadAction(action);
const nativeProjectAction = (request: Request, action: string) =>
  action === "resume" || action === "my-tasks" || action === "local-artifact" ||
  (artifactReadAction(action) && request.headers.has("authorization"));
class ProjectRefusal extends Error {
  constructor(readonly status: number, readonly reason: string) { super(reason); }
}
const refuse = (status: number, reason: string): never => { throw new ProjectRefusal(status, reason); };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const natural = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
const sameFields = (row: Record<string, unknown>, fields: string) => hasExactFields(row, fields.split(","));
const issueLink = (value: unknown): value is string => text(value, 240) &&
  /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/[1-9][0-9]*$/.test(value);
function sourceLink(value: unknown): value is string {
  if (!text(value, 240)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && url.href === value;
  } catch { return false; }
}

export async function readSquadProjectAuthority(
  config: ForumAuthorityConfig,
  read: (at: number, signal: AbortSignal) => Promise<ForumAuthoritySnapshot>,
  clock: () => number,
  signal: AbortSignal,
) {
  const authority = getProductionForumAuthority(config, clock);
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    const at = clock();
    let snapshot;
    try {
      snapshot = await read(at, signal);
    } catch (error) {
      if (error instanceof StatementSourceConflict && clock() > at) continue;
      throw error;
    }
    if (!Array.isArray(snapshot.rows) || snapshot.rows.length > 1024) return null;
    const verified = await authority.refresh(snapshot, at);
    signal.throwIfAborted();
    if (clock() > at) continue;
    if (clock() !== at || !verified.ok || roomAuthorityReadDiagnosticsBlock(verified.diagnostics, snapshot, authority.graph, at)) return null;
    return { graph: authority.graph, at };
  }
  return null;
}

export function createSquadProjectService(input: {
  origin: string; squad: LiveSquadSpec; config: ForumAuthorityConfig;
  store: ReturnType<typeof createSquadProjectStore>;
  dispatch?: ReturnType<typeof createSquadPlaneForum>;
  authorizeManagedArtifact?: BotStatementSource["authorizeManagedArtifact"];
  authenticate(request: Request): Promise<{ key: string } | null>;
  authenticateAgent?: (request: Request, scopes: readonly string[]) => Promise<Agent | null>;
  read(at: number, signal: AbortSignal): Promise<ForumAuthoritySnapshot>;
  clock?: () => number;
  fixtureCleanup?: true;
}) {
  const site = new URL(input.origin), { forumId: forum, owner } = input.squad;
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const noncePrefix = squadAgentNoncePrefix(forum);
  const agentSession = input.authenticateAgent ?? ((request, scopes) =>
    authenticateAgentRequest(request, scopes, undefined, undefined, clock, noncePrefix));
  const reply = (status: number, body: object) => Response.json(body, { status, headers: {
    "Cache-Control": "private, no-store", Vary: "Cookie, Origin, Authorization", "X-Content-Type-Options": "nosniff",
  } });

  async function authorize(request: Request, signal: AbortSignal, action: string): Promise<Actor> {
    const isNative = nativeProjectAction(request, action);
    const scopes = action === "local-artifact" ? LOCAL_SQUAD_ARTIFACT_SCOPES : [SQUAD_AGENT_SCOPE];
    const agent = isNative ? await agentSession(request, scopes) : null;
    const session = isNative ? null : await input.authenticate(request);
    if (!agent && !session) return refuse(403, "authentication");
    const authority = await readSquadProjectAuthority(input.config, input.read, clock, signal);
    if (!authority || clock() !== authority.at || authority.graph.ownerOf(forum, authority.at) !== owner)
      return refuse(503, "authority");
    const { graph, at } = authority;
    const principal = agent?.agent ?? (session && graph.principalForKey(session.key, at));
    if (!principal || !graph.checkForumSee(forum, principal, at).allowed)
      return refuse(403, "access");
    if (agent && agent.principal !== owner)
      return refuse(403, "access");
    if ((isNative || (action !== "board" && !artifactReadAction(action))) &&
        !graph.checkPost(forum, principal, at).allowed) return refuse(403, "access");
    if ((action === "delegate" || action === "cleanup-fixture") && principal !== owner)
      return refuse(403, "owner-required");
    return { principal, graph, at, agent: isNative, delegationId: agent?.delegationId };
  }

  function eligible(actor: Actor, principal: string) {
    return actor.graph.checkForumSee(forum, principal, actor.at).allowed &&
      actor.graph.checkPost(forum, principal, actor.at).allowed;
  }

  async function publishLocalArtifact(body: Record<string, unknown>, request: Request, signal: AbortSignal,
    actor: Actor, current: Awaited<ReturnType<typeof input.store.read>>) {
    if (!sameFields(body, "action,artifact,forum,signature,taskRevision") || !natural(body.taskRevision) ||
        typeof body.signature !== "string" || !/^[A-Za-z0-9_-]{128}$/.test(body.signature))
      return refuse(400, "artifact-fields");
    const artifact = parseLocalSquadArtifact(body.artifact);
    if (!artifact) return refuse(400, "artifact-fields");
    if (!actor.delegationId) return refuse(403, "authentication");
    const { project, etag } = current;
    const scope = { origin: site.origin, forum, delegationId: actor.delegationId, taskRevision: body.taskRevision };
    const changed = applyLocalSquadArtifact(project, scope, artifact, body.signature, actor.principal, actor.at);
    const writer = await authorize(request, signal, "local-artifact");
    if (writer.principal !== actor.principal || writer.delegationId !== actor.delegationId) return refuse(403, "access");
    if (changed) {
      project.cursor++;
      await input.store.save(project, etag, signal);
    }
    const { taskId, artifactId, revisionId } = artifact.draft;
    return reply(200, { version: 1, taskId, artifactId, revisionId });
  }

  function managedAssignment(project: SquadProject, taskId: string, planeTaskId: string, actor: Actor) {
    const task = project.tasks.find(row => row.id === taskId);
    const run = task && currentProjectDelivery(project, task);
    if (!task || !run || run.delegate !== actor.principal || run.planeTaskId !== planeTaskId ||
        !isPublicationDigest(run.delegationId)) return refuse(409, "assignment");
    // Reserving the assignment advances the task revision once. Any later
    // task change invalidates output produced from the reserved revision.
    if (task.revision !== run.taskRevision + 1) return refuse(409, "revision");
    return { task, run, delegationId: run.delegationId };
  }

  async function publishManagedArtifact(body: Record<string, unknown>, signal: AbortSignal, actor: Actor,
    current: Awaited<ReturnType<typeof input.store.read>>) {
    if (!input.authorizeManagedArtifact) return refuse(503, "artifact-authority");
    const { project, etag } = current;
    if (body.action === "managed-artifact-context") {
      if (!sameFields(body, "action,forum,planeTaskId,taskId") || !projectUuid(body.taskId) || !projectUuid(body.planeTaskId))
        return refuse(400, "artifact-fields");
      const { run, delegationId } = managedAssignment(project, body.taskId, body.planeTaskId, actor);
      return reply(200, { delegationId, taskRevision: run.taskRevision });
    }
    const artifact = parseLocalSquadArtifact(body.artifact);
    const publication = parseManagedArtifactPublication(body.publication);
    if (!sameFields(body, "action,artifact,forum,publication,taskRevision") || !natural(body.taskRevision) ||
        !artifact || !publication) return refuse(400, "artifact-fields");
    const { taskId, artifactId, revisionId } = artifact.draft;
    if (publication.forum_id !== forum || publication.principal !== actor.principal)
      return refuse(403, "artifact-access");
    const { task, run, delegationId } = managedAssignment(project, taskId, publication.task_id, actor);
    if (run.taskRevision !== body.taskRevision) return refuse(409, "revision");
    if (publication.bot_id !== run.botId || publication.assignment_id !== run.assignmentId ||
        publication.session_id !== run.sessionId || publication.delegation_id !== delegationId)
      return refuse(409, "assignment");

    const changed = applyManagedArtifact(project, task, body.taskRevision, artifact, publication, actor.at);
    const decision = await input.authorizeManagedArtifact(publication, signal);
    if (decision === "refused") return refuse(403, "artifact-authority");
    if (decision === "conflict") return refuse(409, "artifact-authority");
    if (decision !== "accepted") return refuse(503, "artifact-authority");
    signal.throwIfAborted();
    if (changed) {
      project.cursor++;
      await input.store.save(project, etag, signal);
    } else {
      // A retry also needs to survive local reassignment during the ACL call.
      const latest = await input.store.read(signal);
      if (latest.etag !== etag) return refuse(409, "revision");
    }
    return reply(200, { version: 1, taskId, artifactId, revisionId });
  }

  async function dispatch(request: Request, signal: AbortSignal, action: "tasks" | "control", body: object) {
    if (!input.dispatch) return refuse(404, "plane-assignment");
    const result = await input.dispatch(new Request(request.url, {
      method: "POST", headers: request.headers, body: JSON.stringify(body), signal,
    }), action);
    if (!result.ok) {
      await result.body?.cancel();
      return refuse(result.status, "plane-assignment");
    }
    return await readBoundedIdentityJson(result, 4096, signal) as { taskId: string; status: string; principal: string };
  }

  async function delegate(body: Record<string, unknown>, request: Request, signal: AbortSignal, actor: Actor,
    current: Awaited<ReturnType<typeof input.store.read>>) {
    if (!input.dispatch) return refuse(404, "plane-assignment");
    const intent = parseSquadPlaneCommand("tasks", body.intent);
    const credential = request.headers.get("authorization");
    const { delegate, delegationId, note = "" } = body;
    const fields = "action,cursor,delegate,delegationId,forum,intent,";
    if (!(sameFields(body, fields + "taskId,taskRevision") || sameFields(body, fields + "note,taskId,taskRevision")) ||
        typeof note !== "string" || note.length > 500 || note.includes("\0") ||
        !intent || !natural(body.cursor) || !natural(body.taskRevision) || !projectUuid(body.taskId) ||
        !credential || !/^Bearer [A-Za-z0-9._~-]{1,8185}$/.test(credential) ||
        typeof delegate !== "string" || !isSeaPubkey(delegate) ||
        typeof delegationId !== "string" || !/^[a-f0-9]{64}$/.test(delegationId))
      return refuse(400, "delegate-fields");
    if (delegate === actor.principal || !eligible(actor, delegate)) return refuse(403, "delegate-access");
    const { project } = current;
    const task = project.tasks.find(row => row.id === body.taskId);
    if (!task) return refuse(404, "task");
    if (task.status === "completed" || (task.status !== undefined && task.owner !== actor.principal &&
        !(task.owner === delegate && (task.status === "assigned" || task.status === "active"))))
      return refuse(409, "assignment");
    const previous = latestProjectDelegation(project, task.id);
    const intentBody = { ...intent.scope, bot_id: intent.bot_id, principal: delegate, delegation_id: delegationId };
    const digest = projectDigest(note ? { ...intentBody, note } : intentBody);
    let registered: ProjectDelegation;
    let recovered = false;
    if (previous?.taskRevision === body.taskRevision && previous.intentDigest === digest && previous.status !== "rejected") {
      if (previous.status === "accepted") {
        if (currentProjectDelivery(project, task) !== previous) return refuse(409, "assignment");
        return reply(200, projectBoard(project));
      }
      if (previous.leaseUntil > clock()) return refuse(409, "assignment-in-progress");
      const currentActor = await authorize(request, signal, "delegate");
      if (!eligible(currentActor, delegate)) return refuse(403, "delegate-access");
      recovered = true;
      previous.leaseUntil = clock() + 20;
      registered = previous;
      await input.store.save(project, current.etag, signal);
    } else {
      if (task.revision !== body.taskRevision || project.cursor !== body.cursor || previous?.status === "pending" ||
          project.ledger.some(item => item.sourceTaskId === intent.scope.source_task_id)) return refuse(409, "revision");
      if (previous?.status === "accepted") {
        const priorDelegation = previous.delegationId;
        if (typeof priorDelegation !== "string") return refuse(409, "active-assignment");
        const fact = await dispatch(request, signal, "control", {
          version: 1, bot_id: previous.botId, assignment_id: previous.assignmentId,
          session_id: previous.sessionId, source_task_id: previous.sourceTaskId,
          principal: previous.delegate, delegation_id: priorDelegation,
        });
        if (fact.taskId !== previous.planeTaskId || fact.principal !== previous.delegate ||
            !["completed", "cancelled", "failed"].includes(fact.status)) return refuse(409, "active-assignment");
      }
      const branch = projectBranch(project, task.nodeId);
      if (!branch || project.ledger.length >= 160) return refuse(409, "project-capacity");
      const nextActor = await authorize(request, signal, "delegate");
      if (!eligible(nextActor, delegate)) return refuse(403, "delegate-access");
      registered = {
        taskId: task.id, taskRevision: task.revision, cursor: ++project.cursor, requestedBy: actor.principal,
        delegate, delegationId, botId: intent.bot_id, assignmentId: intent.scope.assignment_id, sessionId: intent.scope.session_id,
        sourceTaskId: intent.scope.source_task_id, intentDigest: digest, context: { task: { ...task }, branch },
        ...(note ? { note } : {}), status: "pending", leaseUntil: clock() + 20,
      };
      task.revision++;
      project.ledger.push(registered);
      await input.store.save(project, current.etag, signal);
    }
    let fact: { taskId: string; status: string; principal: string };
    try {
      fact = await dispatch(request, signal, "tasks", intentBody);
    } catch (error) {
      // A transport error is ambiguous. Leave the reservation fenced so an
      // exact retry can reconcile it after the short dispatch lease expires.
      if (recovered || !(error instanceof ProjectRefusal) || ![401, 403, 404, 409, 422].includes(error.status)) throw error;
      const denied = await input.store.read(signal);
      const held = latestProjectDelegation(denied.project, task.id);
      if (held?.status === "pending" && held.intentDigest === registered.intentDigest && held.leaseUntil === registered.leaseUntil) {
        await authorize(request, signal, "delegate");
        held.status = "rejected";
        held.cursor = ++denied.project.cursor;
        await input.store.save(denied.project, denied.etag, signal);
      }
      throw error;
    }
    if (!projectUuid(fact.taskId) || fact.principal !== delegate) return refuse(503, "plane-assignment");
    const refreshed = await input.store.read(signal);
    const held = latestProjectDelegation(refreshed.project, task.id);
    if (!held || held.intentDigest !== registered.intentDigest || held.leaseUntil !== registered.leaseUntil)
      return refuse(409, "revision");
    const currentActor = await authorize(request, signal, "delegate");
    if (!eligible(currentActor, delegate)) return refuse(403, "delegate-access");
    held.status = "accepted";
    held.cursor = ++refreshed.project.cursor;
    held.planeTaskId = fact.taskId;
    await input.store.save(refreshed.project, refreshed.etag, signal);
    return reply(200, projectBoard(refreshed.project));
  }

  async function cleanupFixture(body: Record<string, unknown>, request: Request, signal: AbortSignal,
    current: Awaited<ReturnType<typeof input.store.read>>) {
    if (!input.fixtureCleanup || site.origin !== "https://test.s3r.ch") return refuse(404, "action");
    if (!sameFields(body, "action,cursor,forum,nodeId,runId,taskId") || !natural(body.cursor) ||
        !projectUuid(body.nodeId) || !projectUuid(body.taskId) || body.nodeId === body.taskId ||
        typeof body.runId !== "string" || !/^[1-9][0-9]{0,19}-[1-9][0-9]{0,19}-gateway-test$/.test(body.runId))
      return refuse(400, "fixture-fields");
    if (current.etag === null) return reply(200, { removed: true });
    const { project } = current;
    if (project.cursor !== body.cursor) return refuse(409, "revision");
    const [node] = project.nodes;
    if (project.nodes.length !== 1 || node.id !== body.nodeId || node.parentId !== null ||
        node.title !== "Squad CI " + body.runId)
      return refuse(409, "fixture-ownership");
    if (project.tasks.length > 1 || project.tasks.some(task => task.id !== body.taskId ||
        task.nodeId !== node.id || task.owner !== owner || task.label !== "partner-pilot") ||
        [project.ledger, project.briefs ?? [], project.workbooks ?? [], project.previews ?? []]
          .some(rows => rows.some(row => row.taskId !== body.taskId)))
      return refuse(409, "fixture-ownership");
    await authorize(request, signal, "cleanup-fixture");
    await input.store.remove(current.etag, signal);
    return reply(200, { removed: true });
  }

  function resume(body: Record<string, unknown>, project: SquadProject, actor: Actor) {
    const byTask = sameFields(body, "action,forum,since,taskId") && projectUuid(body.taskId);
    const byDelivery = sameFields(body, "action,forum,planeTaskId,since") && projectUuid(body.planeTaskId);
    if ((!byTask && !byDelivery) || !natural(body.since)) return refuse(400, "resume-fields");
    const taskId = byTask ? body.taskId
      : project.ledger.findLast(row => row.planeTaskId === body.planeTaskId)?.taskId;
    const task = project.tasks.find(row => row.id === taskId);
    if (!task) return refuse(404, "task");
    const assignment = agentProjectDelivery(project, task, actor.principal, actor.delegationId);
    if (byTask && !assignment && isAssignedProjectContributor(project, task, actor.principal, actor.delegationId)) {
      if (body.since > project.cursor) return refuse(409, "cursor");
      if (body.since === project.cursor) return reply(200, { taskId: task.id, cursor: project.cursor, changed: false });
      const handoff = project.activity?.findLast(entry => entry.taskId === task.id && entry.to === actor.principal && entry.note);
      return reply(200, { taskId: task.id, cursor: project.cursor, changed: true,
        owner: task.owner, delegate: actor.principal, taskRevision: task.revision, outcome: task.outcome,
        issue: task.issue, sources: task.sources, branch: projectBranch(project, task.nodeId), label: task.label, stage: task.stage, dependencies: task.dependencies ?? [], handoff });
    }
    if (!assignment || (byDelivery && assignment.planeTaskId !== body.planeTaskId)) return refuse(404, "task");
    if (body.since > assignment.cursor) return refuse(409, "cursor");
    if (body.since === assignment.cursor) return reply(200, { taskId: assignment.taskId, cursor: assignment.cursor, changed: false });
    const handoff = project.activity?.findLast(entry => entry.taskId === task.id && entry.to === actor.principal && entry.note);
    return reply(200, {
      taskId: assignment.taskId, cursor: assignment.cursor, changed: true, planeTaskId: assignment.planeTaskId,
      owner: assignment.context.task.owner, delegate: assignment.delegate, taskRevision: assignment.taskRevision,
      outcome: assignment.context.task.outcome, issue: assignment.context.task.issue, sources: assignment.context.task.sources,
      branch: assignment.context.branch, label: assignment.context.task.label,
      stage: assignment.context.task.stage, dependencies: assignment.context.task.dependencies ?? [], handoff, delegationNote: assignment.note,
    });
  }

  return async (request: Request): Promise<Response> => {
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
      if (request.method !== "POST" || !matchesRequestOrigin(request, site) ||
          request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
        return reply(403, { error: "origin-or-type" });
      let body: unknown;
      try { body = await readBoundedIdentityJson(new Response(request.body), 95000, signal); }
      catch { return reply(400, { error: "request" }); }
      if (!record(body) || body.forum !== forum || typeof body.action !== "string") return reply(404, { error: "project" });
      const action = body.action;
      if (nativeProjectAction(request, action) ? request.headers.has("origin") && !matchesBrowserOrigin(request, site) : !matchesBrowserOrigin(request, site))
        return reply(403, { error: "origin-or-type" });
      const actor = await authorize(request, signal, action);
      const current = await input.store.read(signal);
      const { project } = current;
      if (action === "local-artifact") return await publishLocalArtifact(body, request, signal, actor, current);
      if (action === "managed-artifact-context" || action === "managed-artifact")
        return await publishManagedArtifact(body, signal, actor, current);
      if (action === "board") {
        if (!sameFields(body, "action,forum")) return reply(400, { error: "fields" });
        const reader = await authorize(request, signal, action);
        if (reader.principal !== actor.principal) return refuse(403, "access");
        return reply(200, { ...projectBoard(project), canEdit: reader.graph.checkPost(forum, reader.principal, reader.at).allowed,
          canAssign: reader.principal === owner, viewer: reader.principal,
          reviewNotices: (project.briefs ?? []).flatMap(brief => {
            const revision = brief.revisions.at(-1)?.id;
            const notice = revision === undefined ? undefined : brief.finalReviews?.[revision];
            return notice?.reviewer === reader.principal && notice.requestedAt !== undefined && !notice.decisions?.length
              ? [{ taskId: brief.taskId, revision, mode: notice.mode }] : [];
          }), canDelegate: !!input.dispatch && reader.principal === owner });
      }
      if (action === "resume" || action === "my-tasks") {
        const refreshed = await authorize(request, signal, action);
        if (refreshed.principal !== actor.principal || refreshed.delegationId !== actor.delegationId)
          return refuse(403, "access");
        if (action === "resume") return resume(body, project, refreshed);
        if (!sameFields(body, "action,forum,since") || !natural(body.since)) return refuse(400, "task-fields");
        if (body.since > project.cursor) return refuse(409, "cursor");
        const changed = body.since !== project.cursor;
        const tasks = changed ? project.tasks
          .filter(task => isAssignedProjectContributor(project, task, refreshed.principal, refreshed.delegationId))
          .map(task => {
            const delivery = agentProjectDelivery(project, task, refreshed.principal, refreshed.delegationId);
            const { id, outcome, revision, status, stage, dependencies } = delivery?.context.task ?? task;
            return { id, outcome, revision, status, stage, dependencies: dependencies ?? [], planeTaskId: delivery?.planeTaskId };
          }) : [];
        return reply(200, { cursor: project.cursor, changed, tasks });
      }
      if (isBriefAction(action) || isWorkbookAction(action) || previewReadAction(action)) {
        const checked = await authorize(request, signal, action);
        if (checked.principal !== actor.principal || checked.delegationId !== actor.delegationId)
          return refuse(403, "access");
        const handle = isBriefAction(action) ? handleBriefAction : isWorkbookAction(action) ? handleWorkbookAction : handlePreviewAction;
        const result = handle(body, project, checked, owner, principal => eligible(checked, principal));
        if (result.changed) {
          // Recheck after preparing the change and before the fenced write.
          const writer = await authorize(request, signal, action);
          if (writer.principal !== checked.principal) return refuse(403, "access");
          const reviewer = isBriefAction(action) ? project.briefs?.find(brief => brief.taskId === body.taskId)
            ?.finalReviews?.[String(body.revisionId)]?.reviewer : undefined;
          if ((action === "brief-final-config" || (action === "brief-review" && body.kind === "approve")) &&
              reviewer && !eligible(writer, reviewer)) return refuse(403, "brief-reviewer");
          project.cursor++;
          await input.store.save(project, current.etag, signal);
        }
        const download: { name: string; bytes: BodyInit; contentType: string; headers?: Record<string, string> } | undefined = result.download;
        if (download) return new Response(download.bytes, { headers: {
          "Content-Type": download.contentType, "Cache-Control": "private, no-store",
          ...download.headers,
          "Content-Disposition": `attachment; filename="${download.name}"`,
          "X-Content-Type-Options": "nosniff",
        } });
        const task = project.tasks.find(row => row.id === body.taskId);
        const canReview = !checked.agent && checked.graph.checkPost(forum, checked.principal, checked.at).allowed;
        return reply(200, { ...result.view, canReview, viewer: checked.principal,
          canRevise: canReview && (checked.principal === owner || task?.owner === checked.principal) });
      }
      if (action === "delegate") return await delegate(body, request, signal, actor, current);
      if (action === "cleanup-fixture") return await cleanupFixture(body, request, signal, current);
      if (action === "node") {
        if (!sameFields(body, "action,cursor,forum,id,parentId,title") || !projectUuid(body.id) ||
            (body.parentId !== null && !projectUuid(body.parentId)) || !text(body.title, 120) || !natural(body.cursor))
          return refuse(400, "node-fields");
        const existing = project.nodes.find(row => row.id === body.id);
        if (existing && existing.title === body.title && existing.parentId === body.parentId) return reply(200, projectBoard(project));
        if (project.cursor !== body.cursor || (!existing && project.nodes.length >= 64)) return refuse(409, "revision");
        if (body.parentId !== null && !projectBranch(project, body.parentId, body.id)) return refuse(409, "branch");
        const node = { id: body.id, parentId: body.parentId, title: body.title };
        if (existing) Object.assign(existing, node);
        else project.nodes.push(node);
        if (project.nodes.some(row => !projectBranch(project, row.id))) return refuse(409, "branch");
      } else if (action === "create-task") {
        if (!sameFields(body, "action,forum,id,issue,label,nodeId,outcome,sources") || !projectUuid(body.id) ||
            !projectUuid(body.nodeId) || !text(body.outcome, 240) || !isProjectLabel(body.label) ||
            !(body.issue === null || issueLink(body.issue)) || !Array.isArray(body.sources) ||
            body.sources.length > 4 || !body.sources.every(sourceLink)) return refuse(400, "task-fields");
        if (!project.nodes.some(row => row.id === body.nodeId)) return refuse(404, "node");
        const task: ProjectTask = { id: body.id, nodeId: body.nodeId, label: body.label, outcome: body.outcome,
          issue: body.issue, sources: body.sources, owner: actor.principal, createdBy: actor.principal, revision: 0 };
        const creationDigest = projectDigest(task);
        const existing = project.tasks.find(row => row.id === task.id);
        if (existing) {
          const initial = { id: existing.id, nodeId: existing.nodeId, label: existing.label, outcome: existing.outcome,
            issue: existing.issue, sources: existing.sources, owner: existing.createdBy ?? existing.owner,
            createdBy: existing.createdBy ?? existing.owner, revision: 0 };
          if ((existing.creationDigest ?? projectDigest(initial)) !== creationDigest) return refuse(409, "task-conflict");
          return reply(200, projectBoard(project));
        }
        if (project.tasks.length >= 64 || (project.activity?.length ?? 0) >= 240) return refuse(409, "project-capacity");
        project.tasks.push({ ...task, creationDigest });
        (project.activity ??= []).push({ taskId: task.id, cursor: project.cursor + 1, actor: actor.principal,
          from: null, to: actor.principal, operation: "create", at: actor.at, note: "" });
      } else if (action === "refine-task") {
        const { taskId, taskRevision, outcome, stage, dependencies, note } = body;
        if (!sameFields(body, "action,dependencies,forum,note,outcome,stage,taskId,taskRevision") ||
            !projectUuid(taskId) || !natural(taskRevision) || !text(outcome, 240) || !isProjectStage(stage) ||
            !Array.isArray(dependencies) || dependencies.length > 12 || !dependencies.every(projectUuid) ||
            new Set(dependencies).size !== dependencies.length || typeof note !== "string" ||
            note.length > 500 || note.includes("\0")) return refuse(400, "task-fields");
        const task = project.tasks.find(row => row.id === taskId);
        if (!task) return refuse(404, "task");
        const activity = project.activity ??= [];
        if (task.owner !== actor.principal && owner !== actor.principal) return refuse(403, "task-owner");
        if (task.revision !== taskRevision || task.status === "completed" || activity.length >= 240)
          return refuse(409, "revision");
        if (!validTaskDependencies(project, taskId, dependencies)) return refuse(409, "task-dependencies");
        if (!task.creationDigest) {
          const initialOwner = task.createdBy ?? task.owner;
          task.creationDigest = projectDigest({ id: task.id, nodeId: task.nodeId, label: task.label, outcome: task.outcome,
            issue: task.issue, sources: task.sources, owner: initialOwner, createdBy: initialOwner, revision: 0 });
        }
        Object.assign(task, { outcome, stage, dependencies, revision: task.revision + 1 });
        activity.push({ taskId, cursor: project.cursor + 1, at: actor.at, actor: actor.principal,
          from: task.owner, to: task.owner, operation: "refine", note });
      } else if (action === "task-transition") {
        const { operation, target, note, taskId, taskRevision } = body;
        if (!sameFields(body, "action,forum,note,operation,target,taskId,taskRevision") || !projectUuid(taskId) ||
            !natural(taskRevision) || typeof note !== "string" || note.length > 500 || note.includes("\0"))
          return refuse(400, "task-transition-fields");
        const task = project.tasks.find(row => row.id === taskId);
        if (!task) return refuse(404, "task");
        const activity = project.activity ??= [];
        if (task.revision !== taskRevision || task.status === "completed" || activity.length >= 240)
          return refuse(409, "revision");
        const pending = latestProjectDelegation(project, task.id);
        if (pending?.status === "pending" && (pending.leaseUntil > clock() || actor.principal !== owner))
          return refuse(409, "assignment-in-progress");
        const from = task.owner;
        const ownTask = from === actor.principal;
        switch (operation) {
          case "assign":
          case "handoff":
            if (operation === "assign" ? actor.principal !== owner : !ownTask) return refuse(403, "task-owner");
            if (typeof target !== "string" || !isSeaPubkey(target) || target === from || !eligible(actor, target)) return refuse(403, "recipient");
            task.owner = target;
            task.status = "assigned";
            break;
          case "claim":
            if (from !== null || target !== null) return refuse(409, "assigned");
            task.owner = actor.principal;
            task.status = "active";
            break;
          case "accept":
          case "release":
          case "complete":
            if (!ownTask || target !== null) return refuse(403, "task-owner");
            if (operation === "accept" && task.status !== "assigned" ||
                operation === "complete" && task.status === "assigned") return refuse(409, "task-status");
            if (operation === "complete" && task.dependencies?.some(dependency =>
              project.tasks.find(candidate => candidate.id === dependency)?.status !== "completed"))
              return refuse(409, "task-dependencies");
            if (operation === "release") task.owner = null;
            task.status = operation === "accept" ? "active" : operation === "release" ? "open" : "completed";
            break;
          default:
            return refuse(400, "task-operation");
        }
        if (pending?.status === "pending") {
          pending.status = "rejected";
          pending.cursor = project.cursor + 1;
        }
        if (!task.createdBy && from) task.createdBy = from;
        task.revision++;
        activity.push({ taskId, cursor: project.cursor + 1, at: actor.at, actor: actor.principal,
          from, to: task.owner, operation, note });
      } else return refuse(404, "action");
      const checked = await authorize(request, signal, action);
      if (checked.principal !== actor.principal) return refuse(403, "access");
      if (action === "task-transition" && (body.operation === "assign" || body.operation === "handoff") &&
          (typeof body.target !== "string" || !isSeaPubkey(body.target) || !eligible(checked, body.target))) return refuse(403, "recipient");
      project.cursor++;
      await input.store.save(project, current.etag, signal);
      return reply(200, projectBoard(project));
    } catch (error) {
      if (error instanceof ProjectRefusal || error instanceof ArtifactRefusal) return reply(error.status, { error: error.message });
      if (error instanceof RecordConflict) return reply(409, { error: "revision" });
      return reply(503, { error: "project-unavailable" });
    }
  };
}
