"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { btnSecondary, panel } from "@/lib/brand-ui";
import { isSeaPubkey } from "@/lib/identity/forum-check";
import { startRoomMeeting, type MeetingStatus } from "@/lib/room-meeting-client";
import type { IdentitySession } from "@/lib/identity/session-client";
import { useRoomAuthority } from "./RoomAuthorityProvider";
import { useIdentitySession } from "./useIdentitySession";

function statusLabel(status: MeetingStatus | null) {
  if (!status) return "";
  if (status.state !== "transport") return {
    waiting: "Waiting for the other participant to join.",
    capture: "Allow access to your camera and microphone.",
    ended: "Call ended.",
    failed: "Call stopped. Check room access and try again.",
  }[status.state];
  const { connection, path } = status.transport;
  if (connection === "connected") {
    if (path === "direct") return "Connected directly.";
    if (path === "relayed") return "Connected through a TURN relay.";
    return "Connected. Checking the network path.";
  }
  if (connection === "disconnected") return "Connection interrupted.";
  return "Connecting…";
}

export function RoomMeeting({ roomId }: { roomId: string }) {
  const session = useIdentitySession();
  const { current } = useRoomAuthority();
  const tenant = current?.meetingTenant;
  if (!session || !tenant) return null;
  const key = JSON.stringify([tenant, roomId, session.principal, session.currentKey, session.expiresAt]);
  return <RoomMeetingCall key={key} tenant={tenant} roomId={roomId} session={session} />;
}

function RoomMeetingCall({ tenant, roomId, session }: {
  tenant: string;
  roomId: string;
  session: IdentitySession;
}) {
  const [target, setTarget] = useState("");
  const [relay, setRelay] = useState(false);
  const [status, setStatus] = useState<MeetingStatus | null>(null);
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const call = useRef<ReturnType<typeof startRoomMeeting> | null>(null);
  const attempt = useRef(0);
  const playback = useRef<HTMLVideoElement>(null);
  const inputId = useId();
  const active = status?.state === "waiting" || status?.state === "capture" || status?.state === "transport";
  const principal = target.trim();
  const valid = isSeaPubkey(principal) && principal !== session.principal;

  useLayoutEffect(() => () => {
    attempt.current++;
    call.current?.close();
  }, []);

  useEffect(() => {
    const video = playback.current;
    if (!video) return;
    video.srcObject = remote;
    return () => { video.srcObject = null; };
  }, [remote]);

  function join(event: FormEvent) {
    event.preventDefault();
    if (!valid || call.current) return;
    const generation = ++attempt.current;
    let incoming: MediaStream | null = null;
    setRemote(null);
    call.current = startRoomMeeting({
      tenant, room: roomId, principal: session.principal, currentKey: session.currentKey, peer: principal,
      allowRelay: relay,
      capture: () => navigator.mediaDevices.getUserMedia({ audio: true, video: true }),
      changed(next) {
        if (attempt.current !== generation) return;
        setStatus(next);
        if (next.state === "ended" || next.state === "failed") {
          call.current = null;
          incoming = null;
          setRemote(null);
        }
      },
      received(tracks) {
        if (attempt.current !== generation) return;
        if (!incoming) {
          incoming = new MediaStream(tracks);
          setRemote(incoming);
        } else {
          for (const track of tracks) if (!incoming.getTrackById(track.id)) incoming.addTrack(track);
        }
      },
    });
  }

  return (
    <section className={`mt-6 space-y-3 ${panel}`} aria-label="Room video call">
      <h2 className="text-sm font-semibold text-ink">Room video call</h2>
      <p className="text-xs text-ink-muted">Both participants must join using the other person’s identity.</p>
      <details className="text-xs text-ink-muted">
        <summary>Your call identity</summary>
        <code className="break-all">{session.principal}</code>
      </details>
      <form onSubmit={join} className="space-y-3">
        <div className="space-y-1">
          <label htmlFor={inputId} className="block text-sm">Other participant’s identity</label>
          <input id={inputId} value={target} maxLength={128} disabled={active}
            autoComplete="off" spellCheck={false} onChange={event => setTarget(event.target.value)}
            className="w-full rounded border border-rule bg-ground px-2 py-1.5 text-sm text-ink" />
        </div>
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          <input type="checkbox" checked={relay} disabled={active} onChange={event => setRelay(event.target.checked)} />
          Allow TURN relay if a direct connection is unavailable
        </label>
        {active
          ? <button type="button" className={btnSecondary} onClick={() => call.current?.close()}>Leave call</button>
          : <button type="submit" className={btnSecondary} disabled={!valid}>Join with camera and microphone</button>}
      </form>
      {status && <p role="status" className="text-xs text-ink-muted">{statusLabel(status)}</p>}
      {status?.state === "transport" && status.relay === "unavailable" &&
        <p className="text-xs text-ink-muted">TURN relay is unavailable. Direct connections can still work.</p>}
      {remote && <video ref={playback} autoPlay playsInline controls aria-label="Other participant"
        className="aspect-video w-full rounded bg-black" />}
    </section>
  );
}
