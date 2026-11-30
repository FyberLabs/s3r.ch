import assert from "node:assert/strict";
import test from "node:test";
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { installJsdomReactEnv } from "./jsdom-react-test-env";
import { ROOM_CHAT_HOLD_TIMEOUT_MS } from "./room-chat-admission";

test("RoomAuthorityProvider resolving hold expires after ROOM_CHAT_HOLD_TIMEOUT_MS", async (t) => {
  installJsdomReactEnv(t);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  t.after(() => {
    cleanup();
    t.mock.timers.reset();
  });
  const start = 5_000_000;
  t.mock.timers.setTime(start);
  const { RoomAuthorityProvider, useRoomAuthority } = await import("../components/RoomAuthorityProvider");
  function Probe() {
    const { revision } = useRoomAuthority();
    return createElement("span", { "data-revision": String(revision) });
  }
  const ui = render(createElement(RoomAuthorityProvider, { session: undefined, children: createElement(Probe) }));
  assert.equal(ui.container.querySelector("[data-revision]")?.getAttribute("data-revision"), "0");
  await act(async () => {
    t.mock.timers.tick(ROOM_CHAT_HOLD_TIMEOUT_MS + 1);
    await Promise.resolve();
  });
  const next = Number(ui.container.querySelector("[data-revision]")?.getAttribute("data-revision"));
  assert.ok(next >= 1);
});