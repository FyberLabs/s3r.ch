"use client";

import { signForumRecord } from "@/lib/forum-sign";
import { cacheSquadName } from "@/lib/squad-name-cache";
import { squadLabelWithinCap } from "@/lib/squad-forum-name";
import { spanFetch } from "../lib/spanopticon";
import { useState } from "react";
import type { SeaPair } from "@/lib/identity/sea";
import { mintSquadForumId } from "@/lib/squad-forum-mint";
import { squadForumBootstrapRows } from "@/lib/squad-forum-bootstrap";
import type { LiveSquadSpec } from "@/lib/squad-view";

type Props = {
  pair: SeaPair | null;
  /** Stable Sociacl owner from the authenticated session (not necessarily the signing key). */
  owner: string;
  onCreated: (squad: LiveSquadSpec) => void;
};

export function SquadCreatePanel({ pair, owner, onCreated }: Props) {
  const [label, setLabel] = useState("My squad");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!pair || !owner || busy) return;
    setBusy(true);
    setError(null);
    try {
      const at = Math.floor(Date.now() / 1000);
      const forumId = mintSquadForumId(owner);
      const trimmed = label.trim();
      if (!squadLabelWithinCap(trimmed)) throw Error("Invalid squad name");
      const sig = await signForumRecord({ forumId, label: trimmed }, pair);
      if (!sig) throw Error("Cannot sign squad name");
      const rows = await squadForumBootstrapRows(pair, at, owner, forumId);
      const response = await spanFetch("/forums/create", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: 1, label: trimmed, forumId, rows }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.squad?.forumId !== forumId || body.squad.owner !== owner) {
        setError("Could not create squad.");
        return;
      }
      try {
        cacheSquadName(window.localStorage, forumId, sig);
      } catch { /* Storage access may be disabled. */ }
      onCreated({ forumId, owner, label: trimmed });
    } catch {
      setError("Could not create squad.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-6 rounded-lg border border-ink/10 bg-canvas p-4">
      <h2 className="text-lg font-semibold text-ink">Create a squad</h2>
      <p className="mt-1 text-sm text-ink-muted">
        A squad is a forum you own under your SEA identity. Members join only through grants you sign.
      </p>
      <label className="mt-4 block text-sm font-medium text-ink" htmlFor="squad-label">
        Name
      </label>
      <input
        id="squad-label"
        className="mt-1 w-full max-w-md rounded border border-ink/20 bg-surface px-3 py-2 text-ink"
        value={label}
        disabled={!pair || busy}
        onChange={event => setLabel(event.target.value)}
      />
      <button
        type="button"
        className="mt-4 rounded bg-signal px-4 py-2 text-sm font-semibold text-surface disabled:opacity-50"
        disabled={!pair || !owner || busy || !label.trim()}
        onClick={() => void create()}
      >
        {busy ? "Creating…" : "Create squad"}
      </button>
      {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
      {!pair && <p className="mt-2 text-sm text-ink-muted">Unlock your SEA identity to create a squad.</p>}
    </div>
  );
}