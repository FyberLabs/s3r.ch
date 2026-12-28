import { squadForForum } from "./squad-forum-client-squad";
import type { ForumAuthorityGraph } from "./identity/forum-authority";

// The host supplies an authenticated session bound to one admitted assignment.
// Neither the browser nor model arguments select credentials or a destination.
export type OwnerReadSession = Readonly<{
  principal: string;
  forumId: string;
  sourceTaskId: string;
  taskId: string;
  graph: ForumAuthorityGraph;
  call(name: "readSquadTaskStatus", args: { source_task_id: string }, signal: AbortSignal): Promise<unknown>;
}>;

export type OwnerStatus =
  | { kind: "denied" | "unavailable" | "discarded" }
  | { kind: "ready"; forumId: string; activity: string; status: string; desired: string };

const uuid = (id: string) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) &&
  id !== "00000000-0000-0000-0000-000000000000";
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && !!v && !Array.isArray(v);

function project(result: unknown, session: OwnerReadSession): OwnerStatus {
  if (!record(result)) return { kind: "unavailable" };
  if (result.isError === true) {
    const first = Array.isArray(result.content) ? result.content[0] : null;
    return { kind: first?.type === "text" && first.text === "squad_task_unavailable" ? "denied" : "unavailable" };
  }
  const fact = result.structuredContent;
  if ((result.isError !== undefined && result.isError !== false) || !record(fact) ||
      Object.keys(fact).length !== 4 || !["desired", "status", "task_id", "version"].every(key => Object.hasOwn(fact, key)) ||
      fact.version !== 1 || fact.task_id !== session.taskId ||
      typeof fact.status !== "string" || !["queued", "delivered", "completed", "cancelled", "failed", "unknown"].includes(fact.status) ||
      typeof fact.desired !== "string" || !["running", "paused", "stopped"].includes(fact.desired)) {
    return { kind: "unavailable" };
  }
  return { kind: "ready", forumId: session.forumId, activity: session.taskId.slice(-12),
    status: fact.status, desired: fact.desired };
}

/** Replace the session on every account, assignment or forum change. */
export function createOwnerStatusReader(clock = () => Math.floor(Date.now() / 1000)) {
  let current: OwnerReadSession | null = null;
  let pending: AbortController | undefined;
  function select(session: OwnerReadSession | null) {
    pending?.abort();
    pending = undefined;
    current = session && Object.freeze({ ...session });
  }
  async function read(): Promise<OwnerStatus> {
    const session = current;
    if (!session) return { kind: "denied" };
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    const owns = () => !!session.principal &&
      squadForForum(session.graph, session.forumId, session.principal, clock())?.owner === session.principal;
    try {
      if (!owns() || !uuid(session.sourceTaskId) || !uuid(session.taskId)) return { kind: "denied" };
      const result = await session.call("readSquadTaskStatus", { source_task_id: session.sourceTaskId }, signal);
      if (request.signal.aborted) return { kind: "discarded" };
      if (signal.aborted) return { kind: "unavailable" };
      return owns() ? project(result, session) : { kind: "denied" };
    } catch {
      return { kind: request.signal.aborted ? "discarded" : "unavailable" };
    } finally {
      if (pending === request) pending = undefined;
    }
  }
  return { select, read };
}
