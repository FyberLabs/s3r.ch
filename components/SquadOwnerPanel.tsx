import { SquadOwnerStatus } from "./SquadOwnerStatus";
import { useState } from "react";
import type { SeaPair } from "@/lib/identity/sea";
import { createSquad, readSquadOwner } from "@/lib/squad-owner-journal";

export function SquadOwnerPanel({ pair }: { pair: SeaPair }) {
  const [label, setLabel] = useState("");
  const [squad, setSquad] = useState<Awaited<ReturnType<typeof createSquad>>>();
  const [owner, setOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    setOwner("");
    try {
      if (squad) setOwner(await readSquadOwner(squad));
      else setSquad(await createSquad(pair));
    } catch {
      setError(squad ? "Could not verify the Squad roster." : "Could not create the Squad.");
    } finally {
      setBusy(false);
    }
  }
  return <>
  <form className="space-y-3" onSubmit={event => { event.preventDefault(); void submit(); }}>
    {squad ? <h2>{label.trim()}</h2> : <label>Squad name
      <input id="squad-label" required maxLength={80} value={label} disabled={busy}
        onChange={event => setLabel(event.target.value)} />
    </label>}
    <button type="submit" disabled={busy || !label.trim()}>{squad ? "Refresh roster" : "Create squad"}</button>
    {error && <p role="alert">{error}</p>}
    {owner && <section aria-label="Squad roster"><strong>Owner</strong><p className="break-all">{owner}</p></section>}
  </form>
  {squad && owner && owner === pair.pub && owner === squad.principal &&
    <SquadOwnerStatus key={squad.forum} forumId={squad.forum} principal={owner}
      identity={pair.pub} label={label.trim()} journal={squad} />}
  </>;
}
