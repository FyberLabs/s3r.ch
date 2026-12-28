import { createOwnerStatusReader, type OwnerReadSession, type OwnerStatus } from "./squad-owner-status";

export const ownerOrigin = "https://test.s3r.ch";
type Exchange = (request: Record<string, string>, signal: AbortSignal) => Promise<Record<string, unknown>>;

const exchange: Exchange = (request, signal) => new Promise((resolve, reject) => {
  if (window.location.origin !== ownerOrigin || signal.aborted) return reject(Error("No owner host"));
  const { port1, port2 } = new MessageChannel();
  const close = () => { port1.close(); signal.removeEventListener("abort", abort); };
  const abort = () => { close(); reject(Error("Owner read ended")); };
  signal.addEventListener("abort", abort, { once: true });
  port1.onmessage = event => { close(); resolve(event.data); };
  port1.onmessageerror = abort;
  window.postMessage({ channel: "squad-owner-v1", request }, ownerOrigin, [port2]);
});

export async function readOwnerActivity(
  scope: Pick<OwnerReadSession, "principal" | "forumId" | "graph">,
  signal: AbortSignal, clock: () => number, send: Exchange = exchange,
): Promise<OwnerStatus> {
  const { principal: owner, forumId: forum, graph } = scope;
  const reader = createOwnerStatusReader(clock);
  const clear = () => reader.select(null);
  try {
    if (signal.aborted) return { kind: "discarded" };
    if (!owner || graph.ownerOf(forum, clock()) !== owner) return { kind: "denied" };
    const { source, task, binding } = await send({ op: "bind", owner, forum },
      AbortSignal.any([signal, AbortSignal.timeout(2000)]));
    if (signal.aborted) return { kind: "discarded" };
    if (typeof source !== "string" || typeof task !== "string" ||
        typeof binding !== "string" || binding.length !== 36) return { kind: "unavailable" };
    signal.addEventListener("abort", clear, { once: true });
    reader.select({ ...scope, sourceTaskId: source, taskId: task,
      async call(_name, args, cancellation) {
        const result = await send({ op: "read", owner, forum, binding, source: args.source_task_id }, cancellation);
        return result.denied === true
          ? { isError: true, content: [{ type: "text", text: "squad_task_unavailable" }] } : result;
      },
    });
    return await reader.read();
  } catch {
    return { kind: signal.aborted ? "discarded" : "unavailable" };
  } finally {
    signal.removeEventListener("abort", clear);
    clear();
  }
}
