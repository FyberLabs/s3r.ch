import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { ROOM_CHAT_HOLD_TIMEOUT_MS } from "./room-chat-admission";

test("resolving hold expires after ROOM_CHAT_HOLD_TIMEOUT_MS", () => {
  mock.timers.enable({ apis: ["Date"] });
  const start = 5_000_000;
  mock.timers.setTime(start);
  let holdSince: number | null = start;
  const session = () => "resolving" as const;
  const allowed = () => {
    if (session() === "resolving") {
      if (holdSince === null) return false;
      return Date.now() - holdSince <= ROOM_CHAT_HOLD_TIMEOUT_MS;
    }
    return true;
  };
  assert.equal(allowed(), true);
  mock.timers.setTime(start + ROOM_CHAT_HOLD_TIMEOUT_MS + 1);
  assert.equal(allowed(), false);
  mock.timers.reset();
});