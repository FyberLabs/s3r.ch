import type { LocalTask } from "@/lib/squad-local-task";
import { SquadLocalTask } from "./SquadLocalTask";
import { useEffect, useRef, useState } from "react";
import type { SeaPair } from "@/lib/identity/sea";
import { ownerContext, planeOwner, squadFailure } from "@/lib/squad-plane-owner";

export function SquadPlaneAccess({ pair, squad }: {
  pair: SeaPair; squad: Parameters<typeof ownerContext>[0];
}) {
  const [task, setTask] = useState<LocalTask>();
  const [agent, setAgent] = useState("");
  const [bot, setBot] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, [pair, squad]);

  async function submit(action: "link" | "bind" | "approve" | "revoke") {
    if (busy) return;
    const operation = new AbortController();
    active.current = operation;
    setBusy(true);
    setNotice("");
    try {
      const owner = planeOwner(pair, squad.forum, ownerContext(squad),
        AbortSignal.any([operation.signal, AbortSignal.timeout(15000)]));
      if (action === "link") await owner.link();
      else if (action === "bind") await owner.bind(bot.trim(), agent.trim());
      else await owner.delegate(agent.trim(), action);
      setNotice({ link: "Account linked.", bind: "Bot binding saved.",
        approve: "Agent approved.", revoke: "Agent access revoked." }[action]);
    } catch (error) {
      if (!operation.signal.aborted) setNotice(squadFailure(error, "Could not confirm the change. Check your account and Squad access."));
    } finally {
      if (active.current === operation) setBusy(false);
    }
  }

  return <section aria-label="Agent access" className="grid gap-3 border border-rule bg-panel p-4">
    <h3 className="font-semibold">Agent access</h3>
    <p>Link this Squad identity to your signed-in Hypermesh account.</p>
    <button type="button" disabled={busy} onClick={() => submit("link")}>Link account</button>
    <label>Bot ID<input readOnly={!!task} disabled={busy} value={bot} onChange={e => setBot(e.target.value)} /></label>
    <label>Agent SEA public key<input readOnly={!!task} disabled={busy} value={agent} onChange={e => setAgent(e.target.value)} /></label>
    <p>Approve forum read access for 24 hours or revoke this agent’s active delegations.</p>
    <button type="button" disabled={busy || !agent.trim()} onClick={() => submit("approve")}>Approve agent</button>
    <button type="button" disabled={busy || !agent.trim()} onClick={() => submit("revoke")}>Revoke agent</button>
    <p>Binding replaces the previous agent for this bot in this Squad. It does not grant task access.</p>
    <button type="button" disabled={busy || !agent.trim() || !bot.trim()} onClick={() => submit("bind")}>Bind bot</button>
    <p role="status">{notice}</p>
    {agent.trim() && bot.trim() && <SquadLocalTask key={bot + ":" + agent} pair={pair} squad={squad}
      agent={agent.trim()} bot={bot.trim()} task={task} setTask={setTask} disabled={busy} />}
  </section>;
}
