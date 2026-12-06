import assert from "node:assert/strict";
import test from "node:test";
import { seaSessionCookieNames } from "./identity/sea-session-http";
import vectors from "./identity/vectors/forums.json";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { createRoomMeetingSignaling } from "./room-meeting-signaling-server";
import type { MeetingLease } from "./meeting-signaling-contract";

const origin = "https://test.s3r.ch";
const room = "room_p_" + "a".repeat(128) + "_" + "b".repeat(32);
const otherRoom = "room_p_" + "a".repeat(128) + "_" + "c".repeat(32);
const first = vectors.seaPubkey;
const second = vectors.secondPubkey;

function fixture(onVerify?: (token: string) => Promise<void>, onAuthority?: (room: string) => Promise<void>) {
  const allowed = new Set([first, second]);
  const enrolled = new Set([first, second]);
  const sessions = new Map([["first", first], ["second", second], ["replacement", second]]);
  let time = 1000;
  const route = createRoomMeetingSignaling({
    origin, tenant: "11111111-1111-4111-8111-111111111111",
    clock: () => time,
    async verify(token) {
      await onVerify?.(token);
      const key = sessions.get(token);
      if (!key) throw Error("Session unavailable");
      return { key, id: token, expiresAt: 60_000 };
    },
    async lookupPrincipal(key) {
      return enrolled.has(key) ? key : null;
    },
    async authority(requestedRoom) {
      await onAuthority?.(requestedRoom);
      return {
        current: () => true,
        principal: key => key,
        mayJoin: key => requestedRoom === room && allowed.has(key),
      };
    },
  });
  function post(token: string | null, peer: string, fields: Record<string, unknown>, from = origin) {
    const headers = new Headers({ "origin": from, "content-type": "application/json" });
    if (token) headers.set("cookie", seaSessionCookieNames()[0] + "=" + token);
    return route(new Request(origin + "/api/squad/meeting", {
      method: "POST", headers, body: JSON.stringify({ room, peer, ...fields }),
    }));
  }
  async function connect(): Promise<MeetingLease> {
    const waiting = await post("first", second, { operation: "admit" });
    assert.equal(waiting.status, 200);
    assert.equal((await waiting.json()).state, "waiting");
    const response = await post("second", first, { operation: "admit" });
    assert.equal(response.status, 200);
    const { lease, state } = await response.json();
    assert.equal(state, "ready");
    assert.equal(lease.offerer, first);
    assert.deepEqual(await (await post("first", second, { operation: "admit" })).json(), { state, lease });
    return lease;
  }
  function register(token: string, principal: string) {
    sessions.set(token, principal);
    enrolled.add(principal);
    allowed.add(principal);
  }
  return { allowed, sessions, post, connect, register, advance: (amount: number) => { time += amount; } };
}
function offer(lease: MeetingLease) {
  const sender = lease.participants[0];
  return {
    v: 1, tenant: lease.tenant, room: lease.room, meeting: lease.meeting, generation: lease.generation,
    from: first, to: second, key: sender.key, session: sender.session, seq: 1,
    kind: "offer", body: "v=0\r\n",
  };
}

test("signaling requires two authenticated room members and the site origin", async () => {
  const f = fixture();
  f.sessions.set("unenrolled", forumRotationTestPub(31));
  assert.equal((await f.post(null, second, { operation: "admit" })).status, 401);
  assert.equal((await f.post("first", second, { operation: "admit" }, "https://outside.invalid")).status, 403);
  assert.equal((await f.post("unenrolled", second, { operation: "invalid" })).status, 403);
  assert.equal((await f.post("first", second, { operation: "invalid" })).status, 400);
  assert.equal((await f.post("first", second, { operation: "admit", room: otherRoom })).status, 403);
  await f.connect();
});

test("one principal's pending operations leave signaling capacity for another", { timeout: 10_000 }, async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let held = 0;
  const f = fixture(undefined, async requested => {
    if (requested !== otherRoom || ++held > 2) return;
    if (held === 2) entered.resolve();
    await release.promise;
  });
  const admit = () => f.post("first", second, { operation: "admit", room: otherRoom });
  const pending = [admit(), admit()];
  try {
    await entered.promise;
    assert.equal((await admit()).status, 429);
    assert.equal((await f.post("second", first, { operation: "admit" })).status, 200);
  } finally {
    release.resolve();
    await Promise.all(pending);
  }
  assert.equal((await f.post("first", second, { operation: "admit" })).status, 200);
});

test("frames remain private to the bound recipient and reads acknowledge only delivered frames", async () => {
  const f = fixture();
  const lease = await f.connect();
  const frame = offer(lease);
  const send = (value: unknown) => f.post("first", second, { operation: "send", frame: value });
  const read = (after: number) => f.post("second", first, { operation: "read", after, generation: lease.generation });
  assert.equal((await send({ ...frame, room: otherRoom })).status, 409);
  assert.equal((await send(frame)).status, 200);
  assert.deepEqual(await (await send(frame)).json(), { generation: lease.generation, sequence: 1 });
  assert.equal((await send({ ...frame, body: "different" })).status, 409);
  assert.equal((await read(1)).status, 409);
  assert.deepEqual(await (await read(0)).json(), { generation: lease.generation, frames: [frame] });
  assert.deepEqual(await (await read(1)).json(), { generation: lease.generation, frames: [] });
});

test("current grant withdrawal, proof withdrawal and session replacement close the old lease", async () => {
  for (const event of ["grant", "proof", "replacement", "expiry"]) {
    const f = fixture();
    const lease = await f.connect();
    if (event === "grant") f.allowed.delete(second);
    if (event === "proof") f.sessions.delete("second");
    if (event === "expiry") f.advance(30_000);
    if (event === "replacement") assert.equal((await f.post("replacement", first, { operation: "admit" })).status, 409);
    const response = await f.post("first", second, { operation: "send", frame: offer(lease) });
    assert.ok([403, 409].includes(response.status));
    const body = await response.json();
    assert.deepEqual(body, { error: "meeting-signaling-unavailable" });
  }
});

test("concurrent replacement during admission retires the generation", async () => {
  let joins = 0;
  let pause = false;
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(async token => {
    if (!pause || token !== "first") return;
    if (++joins === 2) release();
    await gate;
  });
  assert.equal((await f.post("first", second, { operation: "admit" })).status, 200);
  pause = true;
  const responses = await Promise.all([
    f.post("second", first, { operation: "admit" }),
    f.post("replacement", first, { operation: "admit" }),
  ]);
  pause = false;
  assert.equal(responses.filter(response => response.status === 200).length, 1);
  assert.equal(responses.filter(response => response.status === 409).length, 1);
  const result = await responses.find(response => response.status === 200)!.json();
  assert.equal(result.state, "ready");
  assert.equal((await f.post("first", second, { operation: "send", frame: offer(result.lease) })).status, 409);
});


test("cancelling a wait prevents the exact attempt from starting camera admission for a peer", async () => {
  const f = fixture();
  const attempt = "ab".repeat(16);
  assert.equal((await f.post("first", second, { operation: "admit", attempt })).status, 200);
  const cancel = await f.post("first", second, { operation: "cancel", attempt });
  assert.deepEqual(await cancel.json(), { state: "closed" });
  const peer = await f.post("second", first, { operation: "admit", attempt: "cd".repeat(16) });
  assert.equal((await peer.json()).state, "waiting");
  assert.equal((await f.post("first", second, { operation: "admit", attempt })).status, 409);
  const replacement = await f.post("first", second, { operation: "admit", attempt: "ef".repeat(16) });
  assert.equal((await replacement.json()).state, "ready");
});

test("a cancellation arriving before its in-flight admission prevents that admission", async () => {
  const f = fixture();
  const attempt = "11".repeat(16);
  assert.equal((await f.post("first", second, { operation: "cancel", attempt })).status, 200);
  assert.equal((await f.post("first", second, { operation: "admit", attempt })).status, 409);
  const peer = await f.post("second", first, { operation: "admit", attempt: "22".repeat(16) });
  assert.equal((await peer.json()).state, "waiting");
});


test("cancellation wins while a second admission verifies the first participant", { timeout: 10_000 }, async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let holdFirstProof = false;
  const f = fixture(async token => {
    if (token === "first" && holdFirstProof) {
      entered.resolve();
      await release.promise;
    }
  });
  const attempt = "ab".repeat(16);
  await f.post("first", second, { operation: "admit", attempt: "11".repeat(16) });
  holdFirstProof = true;
  const pending = f.post("second", first, { operation: "admit", attempt });
  try {
    await entered.promise;
    for (const byte of ["cd", "de", "ef", "fe"]) {
      const unrelated = await f.post("second", first, { operation: "cancel", attempt: byte.repeat(16) });
      assert.equal(unrelated.status, 200);
    }
    const cancel = await f.post("second", first, { operation: "cancel", attempt });
    assert.deepEqual(await cancel.json(), { state: "closed" });
  } finally {
    holdFirstProof = false;
    release.resolve();
  }
  assert.equal((await pending).status, 409);
  const firstAgain = await f.post("first", second, { operation: "admit", attempt: "11".repeat(16) });
  assert.equal((await firstAgain.json()).state, "waiting");
});


test("one participant's pending cancellations do not block another room call", async () => {
  const f = fixture();
  const third = forumRotationTestPub(31), fourth = forumRotationTestPub(32);
  f.register("third", third);
  f.register("fourth", fourth);
  for (const byte of ["ab", "bc", "cd", "de"]) {
    assert.equal((await f.post("first", second, { operation: "cancel", attempt: byte.repeat(16) })).status, 200);
  }
  assert.equal((await f.post("first", second, { operation: "cancel", attempt: "ef".repeat(16) })).status, 429);
  const waiting = await f.post("third", fourth, { operation: "admit", attempt: "11".repeat(16) });
  assert.equal((await waiting.json()).state, "waiting");
  const joined = await f.post("fourth", third, { operation: "admit", attempt: "22".repeat(16) });
  assert.equal((await joined.json()).state, "ready");
});


test("an admission cannot join a waiting peer when its cancellation quota is exhausted", async () => {
  const f = fixture();
  for (const byte of ["ab", "bc", "cd", "de"]) {
    assert.equal((await f.post("second", first, { operation: "cancel", attempt: byte.repeat(16) })).status, 200);
  }
  const waiting = await f.post("first", second, { operation: "admit", attempt: "11".repeat(16) });
  assert.equal((await waiting.json()).state, "waiting");
  const join = await f.post("second", first, { operation: "admit", attempt: "22".repeat(16) });
  assert.equal(join.status, 409);
  const stillWaiting = await f.post("first", second, { operation: "admit", attempt: "11".repeat(16) });
  assert.equal((await stillWaiting.json()).state, "waiting");
});
