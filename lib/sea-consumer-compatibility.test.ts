import assert from "node:assert/strict";
import test from "node:test";
import vectors from "./identity/vectors/principal.json";
import { composeRoomGame, roomGames } from "./room-game";
import { toGunChatNode, fromGunChatNode } from "./chat";
import { createMemoryViewsStore, emptyState } from "./views-store";
import { feedSourceOf, DEPLOYMENT_SELF_NETWORK, observedStorageKey } from "./views-live";
import { validateOwner } from "./views-source-ref";
import { composeNativePost } from "./compose";
import { principalFromPubkey } from "./identity/session-keys";
const [alice, bob] = vectors.accept.map(row => row.input);
test("SEA game start/join/move envelopes survive chat transport and form a board", () => {
  const start = composeRoomGame("room", alice, ["start"], 100); assert.ok(start);
  const join = composeRoomGame("room", bob, ["join", start.id, start.id], 101); assert.ok(join);
  const move = composeRoomGame("room", alice, ["move", start.id, join.id, 0], 102); assert.ok(move);
  const forged = { ...move, id: move.id + "bad", author: bob, ts: 103 };
  const rows = [start, join, move].map(row => fromGunChatNode(toGunChatNode(row))!);
  assert.deepEqual(rows, [start, join, move]);
  const [game] = roomGames([...rows, forged], "room");
  assert.equal(game.x, alice); assert.equal(game.o, bob);
  assert.equal(game.board[0], "X"); assert.equal(game.turn, "O");
});
test("SEA owners retain isolated view storage and native feed source identity", async () => {
  const store = createMemoryViewsStore();
  assert.equal(emptyState(alice, "device").owner, alice);
  assert.equal(observedStorageKey(alice, "view"), `s3rch-views-observed:${alice}:view`);
  const first = await store.read(alice, "device"); assert.equal(first.state.owner, alice);
  await store.update(alice, "device", state => state);
  assert.equal((await store.read(bob, "device")).state.owner, bob);
  const network = DEPLOYMENT_SELF_NETWORK;
  assert.equal(validateOwner(network, alice).ok, true);
  const post = composeNativePost({ address: principalFromPubkey(alice)!, body: "post", entropy: "abcd", nowSeconds: 100 }); assert.ok(post);
  assert.equal(feedSourceOf(post, network)?.ref.owner, alice);
});


test("SEA view unread storage and picker ownership preserve case", async () => {
  const { seenStorageKey } = await import("./views-layout");
  const { buildBrowseTree } = await import("./views-picker");
  assert.equal(seenStorageKey(alice, "view"), `s3rch-views-seen:${alice}:view`);
  assert.notEqual(seenStorageKey(alice, "view"), seenStorageKey(alice.toLowerCase(), "view"));
  const source = { ref: { network: DEPLOYMENT_SELF_NETWORK, owner: alice, kind: "feed" as const, source: "home", v: 1 as const }, label: "Feed" };
  const own = JSON.stringify(buildBrowseTree([source], DEPLOYMENT_SELF_NETWORK, alice));
  const other = JSON.stringify(buildBrowseTree([source], DEPLOYMENT_SELF_NETWORK, alice.toLowerCase()));
  assert.match(own, /Me \(/);
  assert.doesNotMatch(other, /Me \(/);
});
