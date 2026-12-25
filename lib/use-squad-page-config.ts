import { useEffect, useState } from "react";
import type { IdentitySession } from "./identity/session-client";
import { readRoomAuthorityConfig, type RoomAuthorityConfig } from "./room-authority-config";
import type { LiveSquadSpec } from "./squad-view";

type SessionConfig = { session: IdentitySession; config: RoomAuthorityConfig };

export function useSquadPageConfig(session: IdentitySession | null) {
  const [loaded, setLoaded] = useState<SessionConfig | null>(null);
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const { signal } = controller;
    const forum = new URL(window.location.href).searchParams.get("forum");
    void readRoomAuthorityConfig(signal, undefined, forum ?? undefined).then(config => {
      if (signal.aborted) return;
      if (!config?.origin) {
        setLoaded(null);
        return;
      }
      const live = config.squad;
      const squad = live?.forumId && live.owner ? live : null;
      setLoaded({ session, config: { ...config, squad } });
    }).catch(() => {
      if (!signal.aborted) setLoaded(null);
    });
    return () => controller.abort();
  }, [session]);

  const current = loaded?.session === session ? loaded : null;
  return {
    config: current?.config ?? null,
    selectSquad(squad: LiveSquadSpec) {
      setLoaded(previous => previous && previous === current
        ? { ...previous, config: { ...previous.config, squad } }
        : previous);
    },
  };
}
