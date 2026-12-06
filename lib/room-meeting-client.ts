import { readBoundedIdentityJson } from "./identity/bounded-json";
import { isForumObjectId, isSeaPubkey } from "./identity/forum-check";
import {
  createMeetingFrameSequence,
  MEETING_FRAME_BYTES,
  MEETING_LEASE_MS,
  parseMeetingFrame,
  parseMeetingLease,
  type MeetingFrame,
  type MeetingLease,
} from "./meeting-signaling-contract";
import { controlMeetingTransport, type MeetingTransportState } from "./room-meeting";
import { fetchTurnAllocate, iceHasTurn, rtcOptionsFromAllocation } from "./turn-ice";

const signalingPath = "/api/squad/meeting";
const pollInterval = 700;
const requestDeadline = 2_500;
const mailboxBytes = 2 * MEETING_FRAME_BYTES + 1_024;

export type MeetingStatus =
  | { state: "waiting" | "capture" | "ended" | "failed" }
  | { state: "transport"; transport: MeetingTransportState; relay: "available" | "unavailable" | "disabled" };

type MeetingScope = { tenant: string; room: string; principal: string; currentKey: string; peer: string };
type SignalCommand =
  | { operation: "admit"; attempt: string }
  | { operation: "cancel"; attempt: string }
  | { operation: "read"; generation: string; after: number }
  | { operation: "leave"; generation: string }
  | { operation: "send"; frame: MeetingFrame };

function abortableDelay(milliseconds: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

export function startRoomMeeting(input: MeetingScope & {
  allowRelay: boolean;
  capture: () => Promise<MediaStream>;
  changed: (status: MeetingStatus) => void;
  received: (tracks: MediaStreamTrack[]) => void;
  fetcher?: typeof fetch;
  createPeer?: (options: RTCConfiguration) => RTCPeerConnection;
}) {
  const fetcher = input.fetcher ?? fetch;
  const pending = new AbortController();
  const { signal } = pending;
  const { room, principal, currentKey, tenant } = input;
  const peerPrincipal = input.peer;
  const attempt = crypto.randomUUID().replaceAll("-", "");
  const createPeer = input.createPeer ?? (options => new RTCPeerConnection(options));
  let closed = false;
  let lease: MeetingLease | undefined;
  let peer: RTCPeerConnection | undefined;
  let capture: MediaStream | undefined;
  let closeTransport: (() => void) | undefined;
  let outgoing = 0;
  type IceFrame = { kind: "candidate" | "end"; body: RTCIceCandidateInit | null };
  const outgoingIce: IceFrame[] = [];
  const ended = (state: "ended" | "failed") => {
    if (closed) return;
    closed = true;
    const accepted = lease;
    // Cleanup may race an in-flight admission or send. The server binds it
    // to the exact attempt or lease, and local capture ends immediately.
    const cleanup = !accepted ? { operation: "cancel" as const, attempt }
      : Date.now() < accepted.expiresAt ? { operation: "leave" as const, generation: accepted.generation } : null;
    if (cleanup) void request(cleanup, AbortSignal.timeout(requestDeadline)).catch(() => {});
    pending.abort();
    if (closeTransport) closeTransport();
    else {
      peer?.close();
      if (capture) stopTracks(capture);
    }
    input.changed({ state });
  };

  async function request(command: SignalCommand, lifetime: AbortSignal = signal) {
    const bounded = AbortSignal.any([lifetime, AbortSignal.timeout(requestDeadline)]);
    const response = await fetcher(signalingPath, {
      method: "POST",
      mode: "same-origin",
      credentials: "same-origin",
      cache: "no-store",
      keepalive: command.operation === "cancel" || command.operation === "leave",
      redirect: "error",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...command, room, peer: peerPrincipal }),
      signal: bounded,
    });
    if (!response.ok || response.redirected ||
        response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      await response.body?.cancel();
      throw Error("Meeting signaling unavailable");
    }
    const payload = await readBoundedIdentityJson(response, mailboxBytes, bounded);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw Error("Invalid signaling response");
    return payload as Record<string, unknown>;
  }

  async function admit() {
    const stopAt = Date.now() + MEETING_LEASE_MS;
    while (Date.now() < stopAt) {
      const response = await request({ operation: "admit", attempt });
      const at = Date.now();
      if (response.state === "ready") {
        const accepted = parseMeetingLease(response.lease, at);
        if (accepted.tenant !== tenant || accepted.room !== room ||
            !accepted.participants.some(row => row.principal === principal && row.key === currentKey) ||
            !accepted.participants.some(row => row.principal === peerPrincipal)) throw Error("Wrong meeting admission");
        return accepted;
      }
      if (response.state !== "waiting" || typeof response.expiresAt !== "number" ||
          !Number.isSafeInteger(response.expiresAt) || response.expiresAt <= at ||
          response.expiresAt > at + MEETING_LEASE_MS) throw Error("Invalid waiting deadline");
      const remaining = Math.min(stopAt, response.expiresAt) - at;
      if (remaining <= pollInterval) break;
      await abortableDelay(pollInterval, signal);
    }
    return undefined;
  }

  function frameFor(accepted: MeetingLease, kind: MeetingFrame["kind"], body: string | RTCIceCandidateInit | null) {
    const sender = accepted.participants.find(row => row.principal === principal);
    if (!sender) throw Error("Meeting sender unavailable");
    return parseMeetingFrame({
      v: 1, tenant, room, meeting: accepted.meeting, generation: accepted.generation,
      from: principal, to: peerPrincipal, key: currentKey, session: sender.session,
      seq: outgoing + 1, kind, body,
    }, accepted, Date.now());
  }

  async function send(accepted: MeetingLease, kind: MeetingFrame["kind"], body: string | RTCIceCandidateInit | null) {
    const frame = frameFor(accepted, kind, body);
    const ack = await request({ operation: "send", frame });
    if (ack.generation !== accepted.generation || ack.sequence !== frame.seq) throw Error("Wrong signaling acknowledgement");
    outgoing = frame.seq;
  }

  async function sendDescription(
    connection: RTCPeerConnection, accepted: MeetingLease, kind: "offer" | "answer",
  ) {
    const description = kind === "offer" ? await connection.createOffer() : await connection.createAnswer();
    signal.throwIfAborted();
    await connection.setLocalDescription(description);
    signal.throwIfAborted();
    if (!description.sdp) throw Error("Missing local description");
    await send(accepted, kind, description.sdp);
  }

  async function exchange(connection: RTCPeerConnection, accepted: MeetingLease) {
    const sequence = createMeetingFrameSequence(accepted, principal, Date.now());
    let after = 0;
    try {
      if (accepted.offerer === principal) await sendDescription(connection, accepted, "offer");
      while (!signal.aborted && Date.now() < accepted.expiresAt) {
        // Only send local ICE after the corresponding description was accepted.
        if (outgoing > 0) {
          for (const frame of outgoingIce.splice(0)) await send(accepted, frame.kind, frame.body);
        }
        const response = await request({ operation: "read", generation: accepted.generation, after });
        if (response.generation !== accepted.generation || !Array.isArray(response.frames) || response.frames.length > 32)
          throw Error("Wrong meeting generation");
        for (const row of response.frames) {
          signal.throwIfAborted();
          const frame = sequence.accept(row, Date.now());
          if (!frame) continue;
          if (frame.kind === "leave") return;
          if (frame.kind === "offer" || frame.kind === "answer") {
            await connection.setRemoteDescription({ type: frame.kind, sdp: frame.body as string });
            if (frame.kind === "offer") await sendDescription(connection, accepted, "answer");
          } else {
            await connection.addIceCandidate(frame.kind === "candidate" ? frame.body as RTCIceCandidateInit : undefined);
          }
          after = frame.seq;
        }
        await abortableDelay(Math.min(pollInterval, Math.max(1, accepted.expiresAt - Date.now())), signal);
      }
    } finally { sequence.close(); }
  }

  async function run() {
    if (!isForumObjectId(room, "room") || !isSeaPubkey(principal) || !isSeaPubkey(currentKey) ||
        !isSeaPubkey(peerPrincipal) || principal === peerPrincipal) throw Error("Invalid meeting participants");
    input.changed({ state: "waiting" });
    const accepted = await admit();
    if (!accepted) { ended("ended"); return; }
    lease = accepted;
    // Close the attempt even when a permission prompt or pending RTC method has no cancellation API.
    const expiry = setTimeout(() => ended("ended"), Math.max(0, accepted.expiresAt - Date.now()));
    try {
      signal.throwIfAborted();
      input.changed({ state: "capture" });
      const stream = await input.capture();
      if (signal.aborted || Date.now() >= accepted.expiresAt) {
        stopTracks(stream);
        return;
      }
      capture = stream;
      const allocation = input.allowRelay ? await fetchTurnAllocate((target, init) => fetcher(target, {
        ...init, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(requestDeadline)]),
      })) : null;
      signal.throwIfAborted();
      const ice = rtcOptionsFromAllocation(
        allocation && Date.parse(allocation.expiresAt) > Date.now() ? allocation : null,
      );
      const relay = !input.allowRelay ? "disabled" : iceHasTurn(ice.iceServers) ? "available" : "unavailable";
      const connection = createPeer(ice);
      peer = connection;
      const onTrack = (event: RTCTrackEvent) => {
        if (!closed) input.received([event.track]);
      };
      const onIce = (event: RTCPeerConnectionIceEvent) => {
        if (closed || event.candidate?.candidate === "") return;
        if (outgoingIce.length >= 31) { ended("failed"); return; }
        const candidate = event.candidate;
        outgoingIce.push(candidate ? { kind: "candidate", body: {
          candidate: candidate.candidate,
          sdpMid: candidate.sdpMid,
          sdpMLineIndex: candidate.sdpMLineIndex,
          usernameFragment: candidate.usernameFragment,
        } } : { kind: "end", body: null });
      };
      connection.addEventListener("icecandidate", onIce);
      connection.addEventListener("track", onTrack);
      for (const track of stream.getTracks()) connection.addTrack(track, stream);
      const controller = controlMeetingTransport({
        peer: connection,
        tracks: stream.getTracks(),
        authority: {
          expiresAt: accepted.expiresAt,
          current: () => !closed,
          subscribe: revoke => {
            signal.addEventListener("abort", revoke, { once: true });
            return () => signal.removeEventListener("abort", revoke);
          },
        },
        changed: transport => {
          if (closed) return;
          if (transport.connection === "failed" || transport.connection === "closed") ended("failed");
          else input.changed({ state: "transport", transport, relay });
        },
      });
      closeTransport = () => {
        connection.removeEventListener("track", onTrack);
        connection.removeEventListener("icecandidate", onIce);
        controller.close();
      };
      signal.throwIfAborted();
      await exchange(connection, accepted);
      ended("ended");
    } finally { clearTimeout(expiry); }
  }

  void run().catch(() => ended("failed"));

  return { close: () => ended("ended") };
}
