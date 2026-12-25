"use client";

import { spanFetch } from "../lib/spanopticon";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { btnSecondary, field } from "@/lib/brand-ui";
import { shortSea } from "@/lib/forum-squad";
import { SquadBriefPanel } from "./SquadBriefPanel";
import { SquadWorkbookPanel } from "./SquadWorkbookPanel";
import { SquadPreviewPanel } from "./SquadPreviewPanel";
import { squadProjectStageLabels, squadProjectStages } from "@/lib/squad-project-stages";
import type { ProjectBoard, ProjectLabel, ProjectNode } from "@/lib/squad-project";

type Board = ProjectBoard & { canEdit: boolean; canAssign: boolean; viewer: string;
  reviewNotices: { taskId: string; revision: string; mode: "notice" | "approval" }[] };
class ProjectRequestError extends Error {
  constructor(readonly status: number, code?: string) {
    super(code === "task-dependencies" ? "Check that dependencies are complete and do not form a cycle."
      : code === "active-assignment" ? "The previous assignment is still active."
      : code === "assignment-in-progress" ? "Plane is confirming this assignment. Retry shortly."
      : status === 409 ? "The project changed. Refresh and try again."
      : status === 403 ? "Your session cannot perform this action."
      : status === 400 ? "Check the fields and the Plane intent."
      : "The project request could not be confirmed.");
  }
}
async function request(forum: string, body: object, signal: AbortSignal): Promise<Board> {
  const response = await spanFetch(`/forums/${encodeURIComponent(forum)}/project`, { method: "POST", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ forum, ...body }),
  });
  const result = await response.json();
  if (!response.ok) throw new ProjectRequestError(response.status, result?.error);
  return result;
}

export function SquadProjectPanel({ forum }: { forum: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [taskId, setTaskId] = useState("");
  const [nodeId, setNodeId] = useState("");
  const [title, setTitle] = useState("");
  const [parentId, setParentId] = useState("");
  const [outcome, setOutcome] = useState("");
  const [label, setLabel] = useState<ProjectLabel>("partner-pilot");
  const [issue, setIssue] = useState("");
  const [source, setSource] = useState("");
  const [recipient, setRecipient] = useState("");
  const [handoff, setHandoff] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | null>(null);
  const createNodeId = useRef("");
  const createTask = useRef<{ key: string; id: string } | null>(null);
  const draftNode = board?.nodes.find(node => node.id === nodeId);
  const task = board?.tasks.find(candidate => candidate.id === taskId);
  const history = board?.ledger.filter(run => run.taskId === taskId) ?? [];

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setTaskId(new URLSearchParams(window.location.search).get("task") ?? "");
    void request(forum, { action: "board" }, controller.signal).then(value => {
      if (!controller.signal.aborted) setBoard(value);
    }, error => {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Unable to load project.");
    });
    return () => { controller.abort(); active.current?.abort(); };
  }, [forum]);

  async function send(body: object, options?: { success?: () => void; refreshOnError?: boolean }) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const result = await request(forum, body, controller.signal);
      if (controller.signal.aborted) return;
      setBoard(current => ({ ...current, ...result }));
      options?.success?.();
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(error instanceof Error ? error.message : "Unable to update project.");
      if (error instanceof ProjectRequestError && (error.status === 401 || error.status === 403)) setBoard(null);
      else if (options?.refreshOnError) {
        try {
          const current = await request(forum, { action: "board" }, controller.signal);
          if (!controller.signal.aborted) setBoard(current);
        } catch {
          // Keep the original delegation error visible and allow a manual refresh.
        }
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  }

  function selectNode(node?: ProjectNode) {
    setNodeId(node?.id ?? "");
    setTitle(node?.title ?? "");
    setParentId(node?.parentId ?? "");
    createNodeId.current = "";
  }
  function openTask(id: string) {
    setTaskId(id);
    if (id !== taskId) { setHandoff(""); setRecipient(""); }
    const url = new URL(window.location.href);
    if (url.searchParams.get("task") !== id || url.searchParams.get("forum") !== forum) {
      for (const key of ["previewRevision", "briefRevision", "workbookRevision"]) url.searchParams.delete(key);
    }
    url.searchParams.set("forum", forum);
    url.searchParams.set("task", id);
    window.history.replaceState(window.history.state, "", url);
  }

  function saveNode(event: FormEvent) {
    event.preventDefault();
    if (!board) return;
    const id = nodeId || (createNodeId.current ||= crypto.randomUUID());
    void send({ action: "node", cursor: board.cursor, id, parentId: parentId || null, title: title.trim() },
      { success: () => { setNodeId(id); createNodeId.current = ""; } });
  }
  function saveTask(event: FormEvent) {
    event.preventDefault();
    if (!draftNode) return;
    const detail = { action: "create-task", nodeId: draftNode.id, outcome: outcome.trim(), label,
      issue: issue.trim() || null, sources: source.trim() ? [source.trim()] : [] };
    const key = JSON.stringify(detail);
    if (createTask.current?.key !== key) createTask.current = { key, id: crypto.randomUUID() };
    const { id } = createTask.current;
    void send({ ...detail, id }, { success: () => {
      createTask.current = null;
      setOutcome("");
      setIssue("");
      setSource("");
      openTask(id);
    } });
  }
  function refine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task) return;
    const fields = new FormData(event.currentTarget);
    void send({ action: "refine-task", taskId: task.id, taskRevision: task.revision,
      outcome: String(fields.get("outcome") ?? "").trim(), stage: fields.get("stage"),
      dependencies: fields.getAll("dependencies"), note: String(fields.get("note") ?? "").trim() },
      { refreshOnError: true });
  }

  function transition(operation: string, target: string | null = null) {
    if (!task) return;
    void send({ action: "task-transition", taskId: task.id, taskRevision: task.revision,
      operation, target, note: handoff.trim() }, {
      refreshOnError: true, success: () => { setHandoff(""); setRecipient(""); },
    });
  }

  function branches(parent: string | null): React.ReactNode {
    const nodes = board?.nodes.filter(node => node.parentId === parent) ?? [];
    return nodes.length > 0 && <ul className="space-y-1 pl-4">{nodes.map(node =>
      <li key={node.id}>
        <button type="button" className="underline" aria-pressed={node.id === nodeId}
          onClick={() => selectNode(node)}>{node.title}</button>
        {board?.tasks.filter(item => item.nodeId === node.id).map(item =>
          <button type="button" className="ml-2 text-sm underline" key={item.id} onClick={() => openTask(item.id)}>{item.outcome}</button>)}
        {branches(node.id)}
      </li>)}</ul>;
  }

  return <details open={taskId ? true : undefined} className="mx-3 mb-3 border border-rule bg-panel p-3">
    <summary className="cursor-pointer font-semibold">Squad project</summary>
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <button type="button" className={btnSecondary} disabled={busy} onClick={() => void send({ action: "board" })}>Refresh project</button>
      <p aria-live="polite" className="text-sm">{busy ? "Updating project…" : message}</p>
    </div>
    {board && <div className="mt-3 grid gap-5 md:grid-cols-2">
      <section className="space-y-2">
        <h2 className="font-semibold">Mind map</h2>
        {branches(null)}
        {board.canEdit && <form className="grid gap-2" onSubmit={saveNode}>
          <button type="button" className={btnSecondary} onClick={() => selectNode()}>New node</button>
          <label>Node title <input required className={field} value={title} maxLength={120} onChange={e => setTitle(e.currentTarget.value)} /></label>
          <label>Parent <select className={field} value={parentId} onChange={e => setParentId(e.currentTarget.value)}>
            <option value="">Root</option>
            {board.nodes.filter(node => node.id !== nodeId).map(node => <option key={node.id} value={node.id}>{node.title}</option>)}
          </select></label>
          <button type="submit" className={btnSecondary} disabled={busy}>Save node</button>
        </form>}
        {board.canEdit && draftNode && <form className="grid gap-2" onSubmit={saveTask}>
          <h3 className="font-semibold">Task from {draftNode.title}</h3>
          <label>Outcome <input required className={field} maxLength={240} value={outcome} onChange={e => setOutcome(e.currentTarget.value)} /></label>
          <label>Label <select className={field} value={label} onChange={e => setLabel(e.currentTarget.value as ProjectLabel)}>
            <option value="partner-pilot">partner-pilot</option><option value="pricing">pricing</option>
          </select></label>
          <label>GitHub issue URL <input type="url" className={field} value={issue} onChange={e => setIssue(e.currentTarget.value)} /></label>
          <label>Source URL <input type="url" className={field} value={source} onChange={e => setSource(e.currentTarget.value)} /></label>
          <button type="submit" className={btnSecondary} disabled={busy}>Create task</button>
        </form>}
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">Project tasks</h2>
        {(board.reviewNotices?.length ?? 0) > 0 && <ul aria-label="Your review notices">
          {board.reviewNotices.map(notice => <li key={notice.revision}>
            <button type="button" className="underline" onClick={() => {
              openTask(notice.taskId);
              const url = new URL(window.location.href);
              url.searchParams.set("briefRevision", notice.revision);
              window.location.assign(url);
            }}>
              {notice.mode === "approval" ? "Final review requested" : "Draft approved"} · {board.tasks.find(item => item.id === notice.taskId)?.outcome}
            </button>
          </li>)}
        </ul>}
        <ul className="space-y-1">{board.tasks.map(item => <li key={item.id}>
          <button type="button" className="underline" aria-pressed={item.id === taskId} onClick={() => openTask(item.id)}>{item.outcome}</button> · {item.label}
        </li>)}</ul>
        {task && <div className="space-y-2">
          <p>Task ID <code className="break-all">{task.id}</code></p>
          <p>Owner {task.owner ? shortSea(task.owner) : "Unassigned"} · {task.status ?? "open"} · Revision {task.revision}</p>
          {(board.activity ?? []).filter(entry => entry.taskId === task.id).map(entry =>
            <p key={entry.cursor} className="break-words text-sm">{entry.operation} · {shortSea(entry.actor)}
              {entry.to && ` → ${shortSea(entry.to)}`} · {new Date(entry.at * 1000).toISOString()}
              {entry.note && ` · ${entry.note}`}
            </p>)}
          {board.canEdit && task.status !== "completed" && <div className="space-y-2">
            <label>Handoff or completion notes <textarea className={field} value={handoff} maxLength={500}
              onChange={event => setHandoff(event.currentTarget.value)} /></label>
            {!task.owner && <button type="button" className={btnSecondary} disabled={busy}
              onClick={() => transition("claim")}>Claim task</button>}
            {task.owner === board.viewer && <>
              {task.status === "assigned" && <button type="button" className={btnSecondary} disabled={busy}
                onClick={() => transition("accept")}>Accept task</button>}
              <button type="button" className={btnSecondary} disabled={busy}
                onClick={() => transition("release")}>Release task</button>
              {task.status !== "assigned" && <button type="button" className={btnSecondary} disabled={busy}
                onClick={() => transition("complete")}>Complete task</button>}
            </>}
            {(task.owner === board.viewer || board.canAssign) && <form className="grid gap-2"
              onSubmit={event => { event.preventDefault(); transition(task.owner === board.viewer ? "handoff" : "assign", recipient.trim()); }}>
              <label>Contributor public key <input className={field} required value={recipient} maxLength={129}
                onChange={event => setRecipient(event.currentTarget.value)} /></label>
              <button type="submit" className={btnSecondary} disabled={busy}>{task.owner === board.viewer ? "Hand off" : "Assign task"}</button>
            </form>}
          </div>}
          {task.stage && <p>Stage {squadProjectStageLabels[task.stage]}</p>}
          {(task.dependencies?.length ?? 0) > 0 && <ul aria-label="Task dependencies">
            {task.dependencies?.map(id => <li key={id}>
              <button type="button" className="underline" onClick={() => openTask(id)}>
                {board.tasks.find(item => item.id === id)?.outcome ?? id}
              </button>
            </li>)}
          </ul>}
          {board.canEdit && task.status !== "completed" && (task.owner === board.viewer || board.canAssign) &&
            <form key={task.id + ":" + task.revision} className="grid gap-2" onSubmit={refine}>
              <label>Outcome <input name="outcome" required className={field} maxLength={240} defaultValue={task.outcome} /></label>
              <label>Stage <select name="stage" className={field} defaultValue={task.stage ?? "design"}>
                {squadProjectStages.map(stage => <option key={stage} value={stage}>{squadProjectStageLabels[stage]}</option>)}
              </select></label>
              <label>Dependencies <select name="dependencies" multiple className={field} defaultValue={task.dependencies ?? []}>
                {board.tasks.filter(candidate => candidate.id !== task.id).map(candidate =>
                  <option key={candidate.id} value={candidate.id}>{candidate.outcome}</option>)}
              </select></label>
              <label>Refinement notes <input name="note" className={field} maxLength={500} /></label>
              <button type="submit" className={btnSecondary} disabled={busy}>Save task changes</button>
            </form>}
          {task.issue && <a href={task.issue} rel="noreferrer" className="underline">GitHub issue</a>}
          {task.sources.map(url => <p key={url}><a href={url} rel="noreferrer" className="break-all underline">{url}</a></p>)}
          {history.length > 0 && <ul aria-label="Plane delegation history" className="space-y-1">
            {history.map(run => <li key={run.cursor} className="break-words text-sm">
              {shortSea(run.requestedBy)} → {shortSea(run.delegate)} · {run.status} · Revision {run.taskRevision}
              {run.note && <p className="whitespace-pre-wrap">{run.note}</p>}
            </li>)}
          </ul>}
          <SquadWorkbookPanel key={"pricing-" + task.id} forum={forum} taskId={task.id} />
          <SquadBriefPanel key={task.id} forum={forum} taskId={task.id} />
          <SquadPreviewPanel key={"preview-" + task.id} forum={forum} taskId={task.id} />
        </div>}
      </section>
    </div>}
  </details>;
}
