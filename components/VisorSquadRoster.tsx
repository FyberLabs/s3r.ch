"use client";

import { useEffect, useState } from "react";
import { shortSea } from "@/lib/forum-squad";
import type { VisorRosterMember } from "@/lib/visor-companion-squad";
import { readVisorSquadRoster } from "@/lib/visor-squad-roster-client";

export function VisorSquadRoster({ forum }: { forum: string }) {
  const [members, setMembers] = useState<readonly VisorRosterMember[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)]);
        const roster = await readVisorSquadRoster(forum, signal);
        if (!signal.aborted) setMembers(roster);
      } catch {
        if (!controller.signal.aborted) setMembers([]);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 15_000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [forum]);

  if (!members.length) return null;
  return <section aria-label="Visor participants" className="space-y-2 px-3 py-2">
    <h2 className="font-semibold">Visor participants</h2>
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {members.map(({ principal, role }) =>
        <li key={principal} title={principal}>
          <span className="font-mono">{shortSea(principal)}</span>{" "}
          <span className="text-ink-muted">{role === "companion" ? "Companion" : "External participant"}</span>
        </li>)}
    </ul>
  </section>;
}
