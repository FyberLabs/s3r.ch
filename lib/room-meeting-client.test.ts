import assert from "node:assert/strict";
import test from "node:test";
import { seaSessionCookieNames } from "./identity/sea-session-http";
import vectors from "./identity/vectors/forums.json";
import { startRoomMeeting } from "./room-meeting-client";
import { createRoomMeetingSignaling } from "./room-meeting-signaling-server";

const origin = "https://room.fixture.test";
const tenant = "11111111-1111-4111-8111-111111111111";
const room = "room_p_" + "a".repeat(128) + "_" + "b".repeat(32);
const first = vectors.seaPubkey;
const second = vectors.secondPubkey;

function fixture() {
  const admitted = Promise.withResolvers<void>();
  const allowed = new Set([first, second]);
  const sessions = new Map([["first", first], ["second", second]]);
  const expiresAt = Date.now() + 60_000;
  const route = createRoomMeetingSignaling({
    origin, tenant,
    async verify(token) {
      const key = sessions.get(token);
      if (!key) throw Error("Session unavailable");
      return { key, id: token, expiresAt };
    },
    async lookupPrincipal(key) { return key; },
    async authority(soul) {
      return { current: () => true, principal: key => key, mayJoin: key => soul === room && allowed.has(key) };
    },
  });
  const sent: unknown[] = [];
  function fetcher(token: string): typeof fetch {
    return async (target, init) => {
      assert.equal(target, "/api/squad/meeting");
      assert.equal(init?.mode, "same-origin");
      assert.equal(init?.credentials, "same-origin");
      assert.equal(init?.redirect, "error");
      const headers = new Headers(init?.headers);
      headers.set("origin", origin);
      headers.set("cookie", seaSessionCookieNames()[0] + "=" + token);
      const request = new Request(origin + target, { ...init, headers });
      const command = JSON.parse(String(init?.body));
      if (command.operation === "send") sent.push(command.frame.kind);
      const response = await route(request);
      if (command.operation === "admit" && token === "first") admitted.resolve();
      return response;
    };
  }
  return { admitted, allowed, fetcher, sent };
}

function participant(principal: string, peer: string, fetcher: typeof fetch, expectedTenant = tenant, failRemote = false) {
  const readDescription = Promise.withResolvers<string>();
  const readCandidate = Promise.withResolvers<RTCIceCandidateInit>();
  const stopped = Promise.withResolvers<string>();
  const descriptions: { local?: RTCSessionDescriptionInit; remote?: RTCSessionDescriptionInit } = {};
  let captures = 0;
  let trackStops = 0;
  let peerCloses = 0;
  const connection = Object.assign(new EventTarget(), {
    iceGatheringState: "complete",
    connectionState: "new",
    async createOffer() { return { type: "offer", sdp: "v=0\r\n" }; },
    async createAnswer() { return { type: "answer", sdp: "v=0\r\n" }; },
    async setLocalDescription(value: RTCSessionDescriptionInit) {
      descriptions.local = value;
    },
    async setRemoteDescription(value: RTCSessionDescriptionInit) {
      if (failRemote) throw Error("RTC description refused");
      descriptions.remote = value;
      readDescription.resolve(value.type);
    },
    async addIceCandidate(value: RTCIceCandidateInit) { readCandidate.resolve(value); },
    addTrack() {},
    close() { peerCloses++; },
  });
  const call = startRoomMeeting({
    tenant: expectedTenant, room, principal, currentKey: principal, peer,
    allowRelay: false,
    fetcher,
    createPeer: () => connection as unknown as RTCPeerConnection,
    capture: async () => {
      captures++;
      return { getTracks: () => [{ stop: () => { trackStops++; } }] } as unknown as MediaStream;
    },
    changed(status) {
      if (status.state === "ended" || status.state === "failed") stopped.resolve(status.state);
    },
    received() {},
  });
  function gatherCandidate(candidate: RTCIceCandidateInit) {
    connection.dispatchEvent(Object.assign(new Event("icecandidate"), { candidate }));
  }
  return { call, readDescription, readCandidate, gatherCandidate, stopped, stats: () => ({ captures, peerCloses, trackStops }) };
}

test("two opted-in participants exchange authenticated SDP and revocation closes both", { timeout: 8_000 }, async t => {
  const owner = fixture();
  const a = participant(first, second, owner.fetcher("first"));
  t.after(() => a.call.close());
  await owner.admitted.promise;
  assert.equal(a.stats().captures, 0);
  const b = participant(second, first, owner.fetcher("second"));
  t.after(() => b.call.close());
  assert.equal(await b.readDescription.promise, "offer");
  assert.equal(await a.readDescription.promise, "answer");
  assert.deepEqual(owner.sent, ["offer", "answer"]);
  const late = { candidate: "candidate:1 1 udp 100 127.0.0.1 12345 typ host",
    sdpMid: "0", sdpMLineIndex: 0, usernameFragment: null };
  a.gatherCandidate(late);
  assert.deepEqual(await b.readCandidate.promise, late);
  owner.allowed.delete(second);
  assert.deepEqual(await Promise.all([a.stopped.promise, b.stopped.promise]), ["failed", "failed"]);
  assert.deepEqual(a.stats(), { captures: 1, peerCloses: 1, trackStops: 1 });
  assert.deepEqual(b.stats(), { captures: 1, peerCloses: 1, trackStops: 1 });
});

test("a lease issued for a different tenant never starts capture", { timeout: 8_000 }, async t => {
  const owner = fixture();
  const a = participant(first, second, owner.fetcher("first"), "22222222-2222-4222-8222-222222222222");
  t.after(() => a.call.close());
  await owner.admitted.promise;
  const b = participant(second, first, owner.fetcher("second"));
  t.after(() => b.call.close());
  assert.equal(await a.stopped.promise, "failed");
  assert.equal(a.stats().captures, 0);
  assert.deepEqual(owner.sent, []);
});


test("an RTC failure closes the current signaling generation for the other participant", { timeout: 8_000 }, async t => {
  const owner = fixture();
  const a = participant(first, second, owner.fetcher("first"), tenant, true);
  t.after(() => a.call.close());
  await owner.admitted.promise;
  const b = participant(second, first, owner.fetcher("second"));
  t.after(() => b.call.close());
  assert.equal(await b.readDescription.promise, "offer");
  assert.deepEqual(await Promise.all([a.stopped.promise, b.stopped.promise]), ["failed", "failed"]);
  assert.deepEqual(a.stats(), { captures: 1, peerCloses: 1, trackStops: 1 });
  assert.deepEqual(b.stats(), { captures: 1, peerCloses: 1, trackStops: 1 });
});
