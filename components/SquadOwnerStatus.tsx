import { useEffect, useRef, useState } from "react";
import { useForumAuthority } from "./ForumAuthorityProvider";
import { forumAuthorityGraphNow } from "@/lib/forum-authority-graph-now";
import { ownerOrigin, readOwnerActivity } from "@/lib/squad-owner-bridge";
import type { OwnerStatus } from "@/lib/squad-owner-status";

export function SquadOwnerStatus({ forumId, principal, label }: {
  forumId: string; principal: string; label: string;
}) {
  const authority = useForumAuthority();
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<OwnerStatus | "loading" | null>(null);
  const clock = () => forumAuthorityGraphNow(authority);
  const owned = authority?.graph.ownerOf(forumId, clock()) === principal;
  useEffect(() => {
    setState(null);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [authority, owned, forumId, principal]);

  if (!authority || !owned || globalThis.location?.origin !== ownerOrigin) return null;

  async function refresh() {
    if (pending.current || !authority) return;
    const controller = new AbortController();
    pending.current = controller;
    setState("loading");
    const next = await readOwnerActivity({ principal, forumId, graph: authority.graph }, controller.signal, clock);
    if (pending.current === controller) {
      pending.current = null;
      setState(next);
    }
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
