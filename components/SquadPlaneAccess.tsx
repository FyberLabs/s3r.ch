import { useEffect, useRef, useState } from "react";
import type { SeaPair } from "@/lib/identity/sea";
import { ownerContext, planeOwner } from "@/lib/squad-plane-owner";

export function SquadPlaneAccess({ pair, squad }: {
  pair: SeaPair; squad: Parameters<typeof ownerContext>[0];
}) {
  const [agent, setAgent] = useState("");
  const [bot, setBot] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, [pair, squad]);

  async function submit(action: "link" | "bind") {
    if (busy) return;
    const operation = new AbortController();
    active.current = operation;
    setBusy(true);
    setNotice("");
    try {
      const owner = planeOwner(pair, squad.forum, ownerContext(squad),
        AbortSignal.any([operation.signal, AbortSignal.timeout(15000)]));
      if (action === "link") await owner.link();
      else await owner.bind(bot.trim(), agent.trim());
      setNotice(action === "link" ? "Account linked." : "Bot binding saved.");
    } catch {
      if (!operation.signal.aborted) setNotice("Could not confirm the change. Check your account and Squad access.");
    } finally {
      if (active.current === operation) setBusy(false);
    }
  }

  return <section aria-label="Agent access" className="grid gap-3 border border-rule bg-panel p-4">
    <h3 className="font-semibold">Agent access</h3>
    <p>Link this Squad identity to your signed-in Hypermesh account.</p>
    <button type="button" disabled={busy} onClick={() => submit("link")}>Link account</button>
    <label>Bot ID<input disabled={busy} value={bot} onChange={e => setBot(e.target.value)} /></label>
    <label>Agent SEA public key<input disabled={busy} value={agent} onChange={e => setAgent(e.target.value)} /></label>
    <p>Binding replaces the previous agent for this bot in this Squad. It does not grant task access.</p>
    <button type="button" disabled={busy || !agent.trim() || !bot.trim()} onClick={() => submit("bind")}>Bind bot</button>
    <p role="status">{notice}</p>
  </section>;
}
