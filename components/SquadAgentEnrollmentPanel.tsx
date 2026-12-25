"use client";

import { spanFetch } from "../lib/spanopticon";
import { useEffect, useRef, useState } from "react";
import { isSeaPubkey } from "@/lib/identity/forum-check";
import type { SeaPair } from "@/lib/identity/sea";
import { signSquadContributorGrant } from "@/lib/squad-contributor-grant";
import { approveSquadAgent, revokeSquadAgent, type SquadAgentEnrollment } from "@/lib/squad-agent-enrollment";

class EnrollmentCapacity extends Error {}
class ContributorIdentityRequired extends Error {}

async function request<T>(forum: string, payload: object, signal: AbortSignal, path = "enrollment"): Promise<T | null> {
  const response = await spanFetch(`/forums/${encodeURIComponent(forum)}/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, forum }), redirect: "error", credentials: "same-origin",
    cache: "no-store", signal,
  });
  if (response.status === 403) {
    if (path === "contributors" && (await response.json().catch(() => null))?.error === "contributor-identity") {
      throw new ContributorIdentityRequired();
    }
    return null;
  }
  if (response.status === 429) throw new EnrollmentCapacity();
  if (!response.ok) throw Error("Squad enrollment unavailable");
  return await response.json() as T;
}

export function SquadAgentEnrollmentPanel({ forum, label, origin, pair }: {
  forum: string; label: string; origin: string; pair: SeaPair;
}) {
  const [state, setState] = useState<SquadAgentEnrollment | null>(null);
  const [agent, setAgent] = useState("");
  const [visorNest, setVisorNest] = useState(false);
  const [localArtifacts, setLocalArtifacts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const action = new AbortController();
    active.current = action;
    request<SquadAgentEnrollment>(forum, { action: "list" }, action.signal).then(value => { if (!action.signal.aborted) setState(value); }, () => {});
    return () => { action.abort(); active.current?.abort(); };
  }, [forum]);

  async function change(action: "admit" | "approve" | "revoke", id: string) {
    if (!state || busy) return;
    active.current?.abort();
    const operation = new AbortController();
    active.current = operation;
    setBusy(true);
    setNotice("");
    try {
      const snapshot = await request<SquadAgentEnrollment>(forum, { action: "list" }, operation.signal);
      operation.signal.throwIfAborted();
      if (!snapshot) throw Error("Squad owner required");
      if (action === "admit") {
        const rows = signSquadContributorGrant(pair, snapshot.owner, forum, id, snapshot.evaluatedAt);
        const saved = await request<{ admission: "admitted" | "existing" }>(
          forum, { contributor: id, rows }, operation.signal, "contributors");
        if (!saved) throw Error("Squad owner required");
        setNotice(saved.admission === "existing"
          ? "Contributor already has access. The existing grants were kept."
          : "Contributor admitted for 24 hours.");
        return;
      }
      const record = action === "approve"
        ? approveSquadAgent(pair, snapshot, origin, id, visorNest, localArtifacts)
        : revokeSquadAgent(pair, snapshot, id);
      const saved = await request<{ id: string }>(forum, { action, record }, operation.signal);
      if (!saved) throw Error("Squad owner required");
      setNotice(action === "approve" ? "Agent approved." : "Agent access revoked.");
    } catch (error) {
      if (!operation.signal.aborted) setNotice(error instanceof EnrollmentCapacity
        ? "This Squad has reached its access record limit."
        : error instanceof ContributorIdentityRequired
          ? "The contributor must register this SEA identity before you can admit it."
          : "Could not confirm the change. Check the current enrollment and try again.");
    } finally {
      if (!operation.signal.aborted) {
        const updated = await request<SquadAgentEnrollment>(forum, { action: "list" }, operation.signal).catch(() => null);
        if (!operation.signal.aborted) {
          if (updated) setState(updated);
          setBusy(false);
        }
      }
    }
  }

  if (!state) return null;
  const agentKey = agent.trim();
  const eligible = isSeaPubkey(agentKey) && !state.grants.some(grant => grant.agent === agentKey && grant.status === "active");
  return <section aria-label="Squad agent enrollment" className="grid gap-2 p-3">
    <h2 className="font-semibold">Agent access</h2>
    <label className="grid gap-1">
      Agent public key for {label}
      <input value={agent} onChange={event => setAgent(event.target.value)} disabled={busy} autoComplete="off" />
    </label>
    <button type="button" disabled={busy || !eligible} onClick={() => void change("admit", agentKey)}>
      Admit contributor for 24 hours
    </button>
    <label>
      <input type="checkbox" checked={visorNest} onChange={event => setVisorNest(event.target.checked)} disabled={busy} />
      Allow this agent to resolve the Visor nest forum
    </label>
    <label>
      <input type="checkbox" checked={localArtifacts}
        onChange={event => setLocalArtifacts(event.target.checked)} disabled={busy} />
      Allow artifact drafts on tasks assigned to this agent
    </label>
    <button type="button" disabled={busy || !eligible} onClick={() => void change("approve", agentKey)}>
      Approve for 24 hours
    </button>
    {state.grants.length > 0 && <ul className="grid gap-2">
      {state.grants.map(grant => <li key={grant.id} className="grid gap-1 break-all">
        <span>{grant.agent} · {grant.status}</span>
        <code>{grant.id}</code>
        {grant.status === "active" && <button type="button" disabled={busy} onClick={() => void change("revoke", grant.id)}>Revoke</button>}
      </li>)}
    </ul>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
