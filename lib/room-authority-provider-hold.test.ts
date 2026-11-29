import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { createRoomChatAdmission, ROOM_CHAT_HOLD_TIMEOUT_MS } from "./room-chat-admission";

test("resolving reader hold denies after timeout via timer", () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const start = 1_000_000;
  mock.timers.setTime(start);
  const admission = createRoomChatAdmission({
    graph: {
      writerKey: () => null,
      principalForKey: () => null,
      checkForumSee: () => ({ allowed: false, reason: "missing-authority" }),
      checkPost: () => ({ allowed: false, reason: "missing-authority" }),
    },
    readerKey: () => null,
    readerSession: () => "resolving",
    readerHoldSinceMs: () => start,
    holdTimeoutMs: ROOM_CHAT_HOLD_TIMEOUT_MS,
    clock: () => Math.floor(start / 1000),
  });
  const row = {
    id: "s3rch:chat:0000000000000000:0000000000000001",
    room: "room_a",
    author: "alice.alice",
    body: "hello",
    ts: Math.floor(start / 1000),
    v: 1 as const,
    sig: "SEA.ignored",
  };
  assert.equal(admission.valid(row), true);
  mock.timers.tick(ROOM_CHAT_HOLD_TIMEOUT_MS + 1);
  assert.equal(admission.valid(row), false);
  mock.timers.reset();
});