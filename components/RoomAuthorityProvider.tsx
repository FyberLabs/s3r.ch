"use client";
import { spanFetch } from "@/lib/spanopticon";
import { roomAuthorityDiagnosticsBlock } from "@/lib/room-authority-diagnostics";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ROOM_CHAT_HOLD_TIMEOUT_MS } from "@/lib/room-chat-admission";
import { mineOwnerChanged } from "@/lib/mine-session";
import type { IdentitySession } from "./useIdentitySession";
import { roomAuthorityFromIdentity } from "@/lib/room-authority-session";
import type { SigningKey } from "@/lib/identity/session-keys";
import { createBrowserForumAuthority } from "@/lib/identity/forum-authority-browser";
import { observeUnlockedForumSigner } from "@/lib/identity/browser-forum-signer";
import { createSquadBrowserSource } from "@/lib/squad-browser-source";
import { createHttpForumAuthorityReader } from "@/lib/forum-authority-http";
import { createRoomChatAdmission, type RoomChatReaderSession } from "@/lib/room-chat-admission";
import { admitBrowserRoom } from "@/lib/room-authority-browser";
import { readRoomAuthorityConfig, type RoomAuthorityConfig as Config } from "@/lib/room-authority-config";
import type { Room } from "@/lib/rooms";

type Controller = ReturnType<typeof controller>;
function controller(
  config: Config,
  session: () => SigningKey | null,
  readerSession: () => RoomChatReaderSession,
  readerHoldSinceMs: () => number | null,
) {
  if (!config.squad) throw new Error("Squad context required for room authority");
  const squad = config.squad;
  const authority = createBrowserForumAuthority(config.config);
  const browser = createSquadBrowserSource({ ...config, squad, fetch: spanFetch });
  const read = createHttpForumAuthorityReader({ endpoint: config.authorityEndpoint, squad });
  let generation = 0, active = true, pending = new AbortController();
  const signer = observeUnlockedForumSigner(pub => pub === session(), () => {
    generation++; pending.abort(); pending = new AbortController();
  });
  const admission = createRoomChatAdmission({
    graph: authority.graph,
    parent: squad.forumId,
    readerKey: session,
    readerSession,
    readerHoldSinceMs: readerHoldSinceMs,
  });
  const unsubscribe = browser.source.subscribe((snapshot, at) => {
    if (snapshot) void authority.refresh(snapshot, at); else authority.invalidate();
  });
  browser.activate();
  return { authority, admission, pair: signer.current, meetingTenant: config.meetingTenant,
    async admit(room: Room, share: boolean) {
      const pair = signer.current(), epoch = generation;
      if (!active || !pair) return false;
      try {
        const result = await admitBrowserRoom({ item: { id: room.id, author: room.owner, ts: room.ts }, share,
          pair, squad, config: config.config, endpoint: "/forums/room", read,
          fetch: spanFetch, signal: pending.signal });
        if (!active || epoch !== generation || signer.current() !== pair) return false;
        const refreshed = await authority.refresh(result.snapshot, result.at);
        return active && epoch === generation && signer.current() === pair && refreshed.ok && !roomAuthorityDiagnosticsBlock(refreshed.diagnostics, result.snapshot, authority.graph, room.id);
      } catch { return false; }
    },
    close() { active = false; generation++; pending.abort(); signer.stop(); unsubscribe(); browser.dispose(); authority.invalidate(); admission.reset(); },
  };
}
const Context = createContext<{ current: Controller | null; revision: number }>({ current: null, revision: 0 });
export function RoomAuthorityProvider({ children, session }: {
  children: ReactNode; session: IdentitySession | null | undefined;
}) {
  const { principal: observed, signingKey } = roomAuthorityFromIdentity(session);
  const [identityPrincipal, setIdentityPrincipal] = useState<string | null>(null);
  // An unresolved refresh fences the reader/signer but preserves same-identity
  // receipts, including Mine-only messages with no mesh replay. A resolved
  // sign-out or identity change still replaces and closes the controller.
  if (mineOwnerChanged(identityPrincipal, observed)) setIdentityPrincipal(observed!);
  const signingKeyRef = useRef<SigningKey | null>(null);
  signingKeyRef.current = signingKey ?? null;
  const observedRef = useRef(observed); observedRef.current = observed;
  const holdSinceRef = useRef<number | null>(null);
  const [holdDeadlinePassed, setHoldDeadlinePassed] = useState(false);
  if (observed === undefined) {
    if (holdSinceRef.current === null) holdSinceRef.current = Date.now();
  } else {
    holdSinceRef.current = null;
    if (holdDeadlinePassed) setHoldDeadlinePassed(false);
  }
  useEffect(() => {
    if (observed !== undefined) return;
    if (holdSinceRef.current === null) holdSinceRef.current = Date.now();
    const started = holdSinceRef.current;
    const timer = setTimeout(() => {
      if (holdSinceRef.current === started) setHoldDeadlinePassed(true);
    }, ROOM_CHAT_HOLD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [observed, holdDeadlinePassed]);
  const [current, setCurrent] = useState<Controller | null>(null), [revision, setRevision] = useState(0);
  useEffect(() => { if (holdDeadlinePassed) setRevision(n => n + 1); }, [holdDeadlinePassed]);
  useEffect(() => {
    setCurrent(null);
    if (!identityPrincipal) return;
    const pending = new AbortController();
    let next: Controller | undefined, stop: (() => void) | undefined;
    void readRoomAuthorityConfig(pending.signal).then(config => {
      if (!config?.squad || pending.signal.aborted || (observedRef.current !== undefined && observedRef.current !== identityPrincipal)) return;
      next = controller(config, () => signingKeyRef.current, () => {
        if (observedRef.current === undefined) return "resolving";
        if (!signingKeyRef.current) return "signed-out";
        return "active";
      }, () => holdSinceRef.current);
      stop = next.authority.subscribe(() => setRevision(n => n + 1));
      setCurrent(next);
    }).catch(() => { /* Missing runtime configuration never falls back to local ACL. */ });
    return () => { pending.abort(); stop?.(); next?.close(); };
  }, [identityPrincipal]);
  const value = useMemo(() => ({ current, revision }), [current, revision]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useRoomAuthority = () => useContext(Context);
