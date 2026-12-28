import { readSquadOwner } from "@/lib/squad-owner-journal";
import { useEffect, useRef, useState } from "react";
import { useForumAuthority } from "./ForumAuthorityProvider";
import { forumAuthorityGraphNow } from "@/lib/forum-authority-graph-now";
import { bindingMatches, ownerOrigin, readOwnerActivity } from "@/lib/squad-owner-bridge";
import type { OwnerStatus } from "@/lib/squad-owner-status";

export function SquadOwnerStatus({ forumId, principal, label, identity, journal }: {
  journal?: Parameters<typeof readSquadOwner>[0];
  forumId: string; principal: string; label: string; identity: string;
}) {
  const authority = useForumAuthority();
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<OwnerStatus | "loading" | null>(null);
  const clock = () => forumAuthorityGraphNow(authority);
  const owns = () => journal
    ? journal.forum === forumId && journal.principal === principal && principal === identity
    : authority?.graph.ownerOf(forumId, clock()) === principal &&
    authority.graph.principalForKey(identity, clock()) === principal;
  const revoked = !journal && authority?.evaluationEpoch() != null && !owns();
  useEffect(() => {
    setState(null);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [authority, journal, revoked, forumId, identity, principal]);

  if (!owns() || globalThis.location?.origin !== ownerOrigin) return null;

  async function refresh() {
    if ((!authority && !journal) || state === "loading") return;
    pending.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    const graph = journal ? {
      ownerOf: (id: string) => id === journal.forum && owns() ? journal.principal : undefined,
    } : authority?.graph;
    if (!graph) return;
    const scope = { principal, forumId, graph };
    setState("loading");

    // A routine snapshot refresh temporarily clears the graph. Keep the
    // request pending, but require a fresh owner mapping before accepting it.
    async function verify() {
      if (journal) {
        const owner = await readSquadOwner(journal);
        return !signal.aborted && owner === principal && owns();
      }
      for (let i = 0; i < 30 && !signal.aborted && authority?.evaluationEpoch() == null; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return !signal.aborted && owns();
    }

    function observe(binding: string) {
      const clear = () => {
        if (pending.current !== controller) return;
        controller.abort();
        pending.current = null;
        setState(null);
      };
      let timer: ReturnType<typeof setTimeout>;
      async function check() {
        if (signal.aborted) return;
        if (!await bindingMatches(scope, binding, signal)) return clear();
        timer = setTimeout(check, 3000);
      }
      timer = setTimeout(check, 3000);
      const expiry = setTimeout(clear, 60000);
      signal.addEventListener("abort", () => { clearTimeout(timer); clearTimeout(expiry); }, { once: true });
    }

    const next = await readOwnerActivity(scope, signal, clock, undefined, observe, verify);
    if (pending.current !== controller) return;
    if (next.kind !== "ready") {
      controller.abort();
      pending.current = null;
    }
    setState(next);
  }

  return <section aria-label="Delegated task" className="mt-3 border border-rule bg-panel p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><strong>Delegated task</strong><p className="text-xs text-ink-muted">{label} · Owner access</p></div>
      <button type="button" className="border border-rule px-3 py-2 font-semibold hover:text-signal"
        disabled={state === "loading"} onClick={refresh}>
        {state === "loading" ? "Checking…" : "Check status"}
      </button>
    </div>
    <p role="status" className="mt-2 text-ink-muted">
      {!state && "Check the task linked to your Visor session. Visor will ask for approval."}
      {state === "loading" && "Waiting for Visor…"}
      {state && state !== "loading" && state.kind === "ready" &&
        <>Status <strong>{state.status}</strong> · Requested {state.desired} · Activity <code>{state.activity}</code></>}
      {state && state !== "loading" && state.kind === "denied" && "Access denied. Check your delegation and approval."}
      {state && state !== "loading" && state.kind === "unavailable" && "Status unavailable. Check the Visor extension and owner session."}
    </p>
  </section>;
}
