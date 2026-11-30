import { IDBFactory } from "fake-indexeddb";
import { scopedGrantClaim, signGrantNode, type GrantProofGraph } from "./grant-delivery-proof";
import { legacyUserSoul } from "./identity/legacy-user-soul";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { admitNativePost, composeNativePost } from "./compose";
import {
  grantedSoul,
  acceptGrantDelivery,
  acceptPersistedGrantDelivery,
  createGrantInboxReader,
  fromGrantDeliveryNode,
  isGrantDeliverableItem,
  isGrantTombstone,
  isPublicGraphSoul,
  prepareGrantItemDelivery,
  prepareGrantRetract,
  prepareGrantRoomDelivery,
  prepareGrantUserDelivery,
  type GrantPutTarget,
} from "./grant-delivery";
import { itemsForTab } from "./feed-tabs";
import type { FeedItem } from "./feed-types";
import {
  applySeeGrant,
  cancelSee,
  checkSee,
  itemSoul,
  roomSoul,
} from "./identity/check";
import { createMemorySeeAcl, grantsOwnedBy, hydrateSeeAcl, persistSeeAcl } from "./identity/see-acl";
import {
  admitComposedRoom,
  composeRoom,
  roomsForTab,
  type Room,
} from "./rooms";
import { admitComposedUser, assembleMineUser, composeUser } from "./users";

import { principalFromPubkey } from "./identity/session-keys";

const ALICE = "axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY.T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU";
const ALICE_PRINCIPAL = principalFromPubkey(ALICE)!;
const BOB = "fPJ7GI0DT36KUjgDBLUaw8CJaeJ38hs1pgtI_EdmmXg.B3dVENuO0EApPZrGn3Qw27p9reY86YIpngS3nSJ4c9E";
const CAROL = "F3yDeuCsSVphgF3y2F7i_HkuKEtl6tWKmOFdnUYHLAE.Y7tYzU6-pViiQJGttA9OcibuFMOh-03znEO74u_Hv9g";
const NOW = 1_700_000_000;
const graph: GrantProofGraph = { writerKey: principal => principal === ALICE ? ALICE : null };
const pair = { pub: ALICE, epub: ALICE, priv: Buffer.from([...Array(31).fill(0), 1]).toString("base64url"), epriv: "" };

function readSigned(acl: ReturnType<typeof createMemorySeeAcl>, target: GrantPutTarget, accessor: string, at: number) {
  const ownerProof = signGrantNode(target.node, pair, graph, target.node.ts);
  assert.ok(ownerProof);
  return acceptGrantDelivery(acl, { ...target.node, ownerProof }, accessor, at,
    { kind: target.kindKey, key: target.objectKey, graph });
}

function nativePost(body = "granted body", entropy = "aa11"): FeedItem {
  const item = composeNativePost({
    body,
    address: ALICE_PRINCIPAL,
    nowSeconds: NOW,
    entropy,
  });
  assert.ok(item);
  return item;
}

function ingestItem(): FeedItem {
  return {
    id: "https://example.test/ingest.xml#1",
    source: "rss",
    kind: "rss",
    author: "me",
    body: "overlay ingest",
    ts: NOW,
    permalink: "https://example.test/ingest.xml",
    tags: ["rss", "user"],
    provenance: "rss:https://example.test/ingest.xml",
  };
}

function mineRoom(title = "granted room", entropy = "bb22"): Room {
  const room = composeRoom({
    title,
    address: ALICE_PRINCIPAL,
    nowSeconds: NOW,
    entropy,
  });
  assert.ok(room);
  return room;
}

function grantFor(claimId: string, accessor = BOB, from = NOW, until = NOW + 60) {
  return { claimId, accessor, from, until };
}

describe("grant-deliverable objects", () => {
  it("native Gun posts are deliverable; URL ingest is a handoff", () => {
    const item = nativePost();
    assert.equal(isGrantDeliverableItem(item), true);
    assert.equal(isGrantDeliverableItem(ingestItem()), false);
    assert.equal(
      isGrantDeliverableItem({
        ...ingestItem(),
        id: "rss:user/1",
      }),
      false,
    );
  });
});

describe("locked grant inbox souls", () => {
  it("lives under s3rch/granted and is not a public graph soul", () => {
    assert.equal(
      grantedSoul(BOB, "items", "s3rch:post:1"),
      `s3rch/granted/${BOB}/items/s3rch:post:1`,
    );
    const item = nativePost();
    const soul = grantedSoul(BOB, "items", item.id);
    assert.equal(soul.startsWith(`s3rch/granted/${BOB}/items/`), true);
    assert.equal(isPublicGraphSoul(soul), false);
    assert.equal(isPublicGraphSoul(itemSoul(item.id)), true);
    assert.equal(isPublicGraphSoul(roomSoul("s3rch:room:x")), true);
    assert.equal(isPublicGraphSoul(legacyUserSoul(ALICE)), true);
  });
});

describe("prepareGrantItemDelivery", () => {
  it("puts the native post on the accessor inbox only after Check passes", () => {
    const acl = createMemorySeeAcl();
    const item = nativePost();
    admitNativePost(acl, item, ALICE_PRINCIPAL);
    const grant = grantFor(item.id);
    assert.deepEqual(
      prepareGrantItemDelivery(acl, item, ALICE, grant, NOW),
      { denied: true, reason: "check" },
    );

    applySeeGrant(acl, ALICE, grant);
    const prepared = prepareGrantItemDelivery(acl, item, ALICE, grant, NOW);
    assert.ok(!("denied" in prepared));
    assert.equal(prepared.accessorKey, BOB);
    assert.equal(prepared.kindKey, "items");
    assert.equal(prepared.soul, grantedSoul(BOB, "items", item.id));
    assert.equal(isPublicGraphSoul(prepared.soul), false);
    assert.equal("retracted" in prepared.node, false);
    if ("retracted" in prepared.node) return;
    assert.equal(prepared.node.kind, "item");
    assert.equal(prepared.node.v, 1);
    assert.equal(prepared.node.payload.includes(item.body), true);
    assert.equal(prepared.node.payload.includes("priv"), false);
  });

  it("denies URL ingest, missing grant, expired window, and self-grant", () => {
    const acl = createMemorySeeAcl();
    const item = nativePost("later", "cc33");
    admitNativePost(acl, item, ALICE_PRINCIPAL);
    applySeeGrant(acl, ALICE, grantFor(item.id, BOB, NOW, NOW + 10));
    assert.deepEqual(
      prepareGrantItemDelivery(acl, ingestItem(), ALICE, grantFor(ingestItem().id), NOW),
      { denied: true, reason: "not-deliverable" },
    );
    assert.deepEqual(
      prepareGrantItemDelivery(acl, item, ALICE, grantFor(item.id, BOB, NOW, NOW + 10), NOW + 10),
      { denied: true, reason: "grant-window" },
    );
    cancelSee(acl, ALICE, BOB, item.id);
    assert.deepEqual(
      prepareGrantItemDelivery(acl, item, ALICE, grantFor(item.id), NOW),
      { denied: true, reason: "check" },
    );
  });
});

describe("prepareGrantRoomDelivery", () => {
  it("delivers the room node and not Public / Network lists", () => {
    const acl = createMemorySeeAcl();
    const room = mineRoom();
    admitComposedRoom(acl, room, ALICE_PRINCIPAL);
    applySeeGrant(acl, ALICE, grantFor(room.id));
    const prepared = prepareGrantRoomDelivery(acl, room, ALICE, grantFor(room.id), NOW);
    assert.ok(!("denied" in prepared));
    assert.equal(prepared.kindKey, "rooms");
    assert.equal(prepared.soul, grantedSoul(BOB, "rooms", room.id));
    assert.equal(roomsForTab("public", [], [room]).length, 0);
    assert.equal(roomsForTab("network", [], [room], []).length, 0);
    assert.equal(roomsForTab("granted", [], [room], [], [room])[0]?.id, room.id);
  });
});

describe("prepareGrantUserDelivery", () => {
  it("delivers only the granted claim, not the private footprint", () => {
    const acl = createMemorySeeAcl();
    const user = composeUser({
      address: ALICE_PRINCIPAL,
      indicators: ["ens:vitalik.eth", "farcaster:dwr"],
      nowSeconds: NOW,
    });
    assert.ok(user);
    admitComposedUser(acl, user, ALICE);
    const grant = grantFor("ens:vitalik.eth");
    applySeeGrant(acl, ALICE, grant);
    const prepared = prepareGrantUserDelivery(acl, user, ALICE, grant, NOW);
    assert.ok(!("denied" in prepared));
    assert.equal(prepared.kindKey, "users");
    assert.equal(prepared.soul, grantedSoul(BOB, "users", scopedGrantClaim(ALICE, "ens:vitalik.eth")));
    if ("retracted" in prepared.node) return;
    assert.equal(prepared.node.payload.includes("ens:vitalik.eth"), true);
    assert.equal(prepared.node.payload.includes("farcaster:dwr"), false);
    assert.equal(prepared.node.payload.includes("priv"), false);
  });

  it("delivers from an assembled Mine overlay, not session-display-only claims", () => {
    const acl = createMemorySeeAcl();
    const overlay = assembleMineUser({
      address: ALICE_PRINCIPAL,
      lookups: { ens: "vitalik.eth", farcaster: "dwr" },
      nowSeconds: NOW,
    });
    assert.ok(overlay);
    admitComposedUser(acl, overlay, ALICE);
    const grant = grantFor("farcaster:dwr");
    applySeeGrant(acl, ALICE, grant);
    const prepared = prepareGrantUserDelivery(acl, overlay, ALICE, grant, NOW);
    assert.ok(!("denied" in prepared));
    if ("retracted" in prepared.node) return;
    assert.equal(prepared.node.payload.includes("farcaster:dwr"), true);
    assert.equal(prepared.node.payload.includes("ens:vitalik.eth"), false);
  });
});

describe("acceptGrantDelivery", () => {
  it("accessor observes the object only with a live grant", () => {
    const holder = createMemorySeeAcl();
    const accessor = createMemorySeeAcl();
    const item = nativePost("hello bob", "dd44");
    admitNativePost(holder, item, ALICE_PRINCIPAL);
    const grant = grantFor(item.id);
    applySeeGrant(holder, ALICE, grant);
    const prepared = prepareGrantItemDelivery(holder, item, ALICE, grant, NOW);
    assert.ok(!("denied" in prepared));

    const accepted = readSigned(accessor, prepared, BOB, NOW);
    assert.ok(!("denied" in accepted));
    assert.ok(!("retracted" in accepted));
    assert.equal(accepted.kind, "item");
    if (accepted.kind !== "item") return;
    assert.equal(accepted.item.body, "hello bob");
    assert.equal(checkSee(accessor, itemSoul(item.id), BOB, NOW).allowed, true);
    assert.equal(checkSee(accessor, itemSoul(item.id), CAROL, NOW).allowed, false);

    const publicSeed: FeedItem[] = [];
    assert.equal(itemsForTab("public", publicSeed, [item]).length, 0);
    assert.equal(itemsForTab("network", publicSeed, [item], []).length, 0);
    assert.equal(
      itemsForTab("granted", publicSeed, [item], [], [accepted.item])[0]?.id,
      item.id,
    );
  });

  it("without a grant (or after revoke) they cannot keep the object", () => {
    const holder = createMemorySeeAcl();
    const accessor = createMemorySeeAcl();
    const item = nativePost("revoked", "ee55");
    admitNativePost(holder, item, ALICE_PRINCIPAL);
    const grant = grantFor(item.id);
    applySeeGrant(holder, ALICE, grant);
    const prepared = prepareGrantItemDelivery(holder, item, ALICE, grant, NOW);
    assert.ok(!("denied" in prepared));
    assert.ok(!("denied" in readSigned(accessor, prepared, BOB, NOW)));

    cancelSee(holder, ALICE, BOB, item.id);
    assert.equal(checkSee(holder, itemSoul(item.id), BOB, NOW).allowed, false);

    const retract = prepareGrantRetract(ALICE, grant, "item", item.id, NOW);
    assert.ok(!("denied" in retract));
    assert.equal(isGrantTombstone(retract.node), true);
    const dropped = readSigned(accessor, retract, BOB, NOW);
    assert.deepEqual(dropped, {
      retracted: true,
      objectId: item.id,
      owner: ALICE,
      kind: "item",
    });
    assert.equal(checkSee(accessor, itemSoul(item.id), BOB, NOW).allowed, false);
  });

  it("expired window and wrong accessor fail closed", () => {
    const holder = createMemorySeeAcl();
    const accessor = createMemorySeeAcl();
    const item = nativePost("window", "ff66");
    admitNativePost(holder, item, ALICE_PRINCIPAL);
    const grant = grantFor(item.id, BOB, NOW, NOW + 5);
    applySeeGrant(holder, ALICE, grant);
    const prepared = prepareGrantItemDelivery(holder, item, ALICE, grant, NOW);
    assert.ok(!("denied" in prepared));
    assert.deepEqual(readSigned(accessor, prepared, CAROL, NOW), {
      denied: true,
      reason: "accessor",
    });
    assert.deepEqual(readSigned(accessor, prepared, BOB, NOW + 5), {
      denied: true,
      reason: "expired",
    });
  });

  it("unknown v and secrets fail closed", () => {
    const accessor = createMemorySeeAcl();
    assert.equal(fromGrantDeliveryNode({ kind: "item", v: 2, objectId: "x" }), null);
    assert.equal(
      fromGrantDeliveryNode({
        kind: "item",
        objectId: "x",
        owner: ALICE,
        accessor: BOB,
        from: NOW,
        until: NOW + 1,
        payload: "{}",
        priv: "nope",
      }),
      null,
    );
    assert.deepEqual(
      acceptGrantDelivery(
        accessor,
        {
          kind: "item",
          objectId: "x",
          owner: ALICE,
          accessor: BOB,
          from: NOW,
          until: NOW + 1,
          payload: JSON.stringify({ id: "x", priv: "nope" }),
          v: 1,
        },
        BOB,
        NOW,
      ),
      { denied: true, reason: "owner-proof" },
    );
  });

  it("requires an owner sign-off before changing the recipient graph", () => {
    const holder = createMemorySeeAcl(), recipient = createMemorySeeAcl(), item = nativePost();
    admitNativePost(holder, item, ALICE_PRINCIPAL);
    const grant = grantFor(item.id);
    applySeeGrant(holder, ALICE, grant);
    const prepared = prepareGrantItemDelivery(holder, item, ALICE, grant, NOW);
    assert.ok(!("denied" in prepared));
    const transport = { kind: prepared.kindKey, key: prepared.objectKey, graph };
    assert.deepEqual(acceptGrantDelivery(recipient, prepared.node, BOB, NOW, transport),
      { denied: true, reason: "owner-proof" });
    assert.deepEqual(recipient.snapshot(), { objects: [], grants: [] });
    assert.ok(!("denied" in readSigned(recipient, prepared, BOB, NOW)));
  });
});

describe("grant delivery vs share-into-mesh", () => {
  it("does not move an unshared Mine post onto Public or Network", () => {
    const acl = createMemorySeeAcl();
    const item = nativePost("still mine", "9900");
    admitNativePost(acl, item, ALICE_PRINCIPAL);
    applySeeGrant(acl, ALICE, grantFor(item.id));
    const prepared = prepareGrantItemDelivery(acl, item, ALICE, grantFor(item.id), NOW);
    assert.ok(!("denied" in prepared));
    const seed: FeedItem[] = [];
    const overlay = [item];
    assert.equal(itemsForTab("public", seed, overlay).some((row) => row.id === item.id), false);
    assert.equal(itemsForTab("network", seed, overlay, []).some((row) => row.id === item.id), false);
    assert.equal(itemsForTab("mine", seed, overlay)[0]?.id, item.id);
  });
});

it("queues distinct inbox proofs beyond the concurrent read limit", async t => {
  let completed = 0;
  let unblock!: () => void;
  const held = new Promise<void>(resolve => { unblock = resolve; });
  t.mock.method(globalThis, "fetch", async () => {
    completed++;
    await held;
    return Response.json({ currentKey: ALICE });
  });
  const owner = createMemorySeeAcl(), recipient = createMemorySeeAcl();
  const controller = new AbortController();
  const receive = createGrantInboxReader(controller.signal);
  const deliveries = Array.from({ length: 33 }, (_, index) => {
    const item = nativePost("queued grant", index.toString(16).padStart(4, "0"));
    admitNativePost(owner, item, ALICE_PRINCIPAL);
    const grant = grantFor(item.id);
    applySeeGrant(owner, ALICE, grant);
    const issuedAt = NOW + index;
    const delivery = prepareGrantItemDelivery(owner, item, ALICE, grant, issuedAt);
    assert.ok(!("denied" in delivery));
    const ownerProof = signGrantNode(delivery.node, pair, graph, issuedAt);
    assert.ok(ownerProof);
    return receive({ ...delivery.node, ownerProof }, BOB, delivery.kindKey, delivery.objectKey);
  });
  try {
    assert.equal(completed, 32);
    unblock();
    for (const evidence of await Promise.all(deliveries)) {
      assert.ok(evidence);
      assert.ok(!("denied" in acceptGrantDelivery(recipient, evidence.node, BOB, NOW + 32, evidence.transport)));
    }
    assert.equal(completed, 33);
  } finally {
    unblock();
    controller.abort();
  }
});

it("retries a revocation while authority is unavailable and stops when the inbox closes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const item = nativePost();
  const grant = grantFor(item.id);
  const owner = createMemorySeeAcl(), recipient = createMemorySeeAcl();
  admitNativePost(owner, item, ALICE_PRINCIPAL);
  applySeeGrant(owner, ALICE, grant);
  const initial = prepareGrantItemDelivery(owner, item, ALICE, grant, NOW);
  assert.ok(!("denied" in initial));
  assert.ok(!("denied" in readSigned(recipient, initial, BOB, NOW)));
  const revoke = prepareGrantRetract(ALICE, grant, "item", item.id, NOW + 1);
  assert.ok(!("denied" in revoke));
  const ownerProof = signGrantNode(revoke.node, pair, graph, revoke.node.ts);
  assert.ok(ownerProof);
  const row = { ...revoke.node, ownerProof };

  let calls = 0;
  let status = 503;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return status === 200 ? Response.json({ currentKey: ALICE }) : new Response(null, { status });
  });
  const controller = new AbortController();
  const receive = createGrantInboxReader(controller.signal);
  const submit = () => receive(row, BOB, revoke.kindKey, revoke.objectKey);
  const settle = () => new Promise<void>(resolve => setImmediate(resolve));
  try {
    const pending = submit();
    await settle();
    assert.equal(calls, 1);
    t.mock.timers.tick(500);
    await settle();
    assert.equal(calls, 2);
    status = 200;
    t.mock.timers.tick(1000);
    const evidence = await pending;
    assert.ok(evidence);
    assert.ok("retracted" in acceptGrantDelivery(recipient, evidence.node, BOB, NOW + 1, evidence.transport));
    assert.equal(checkSee(recipient, itemSoul(item.id), BOB, NOW + 1).allowed, false);

    status = 404;
    assert.equal(await submit(), null);
    t.mock.timers.tick(30_000);
    assert.equal(calls, 4);

    status = 503;
    const closing = submit();
    await settle();
    controller.abort();
    assert.equal(await closing, null);
    t.mock.timers.tick(30_000);
    assert.equal(calls, 5);
  } finally {
    controller.abort();
  }
});

it("persists the latest owner statement, including equal-time revocations, across reloads and stale writes", async () => {
  const factory = new IDBFactory(), holder = createMemorySeeAcl(), firstTab = createMemorySeeAcl();
  const item = nativePost(), grant = grantFor(item.id);
  admitNativePost(holder, item, ALICE_PRINCIPAL);
  applySeeGrant(holder, ALICE, grant);
  const original = prepareGrantItemDelivery(holder, item, ALICE, grant, NOW);
  const revoke = prepareGrantRetract(ALICE, grant, "item", item.id, NOW + 10);
  const regrant = prepareGrantItemDelivery(holder, item, ALICE, grant, NOW + 30);
  const tie = prepareGrantRetract(ALICE, grant, "item", item.id, NOW + 30);
  assert.ok(!("denied" in original) && !("denied" in revoke) && !("denied" in regrant) && !("denied" in tie));
  const accept = (acl: ReturnType<typeof createMemorySeeAcl>, target: GrantPutTarget) => {
    const ownerProof = signGrantNode(target.node, pair, graph, target.node.ts);
    assert.ok(ownerProof);
    return acceptPersistedGrantDelivery(acl, { ...target.node, ownerProof }, BOB, NOW + 30,
      { kind: target.kindKey, key: target.objectKey, graph }, undefined, factory);
  };
  assert.ok(!("denied" in await accept(firstTab, original)));
  const staleTab = await hydrateSeeAcl(createMemorySeeAcl(), factory);
  assert.ok("retracted" in await accept(firstTab, revoke));
  await persistSeeAcl(staleTab, factory);
  const reloaded = await hydrateSeeAcl(createMemorySeeAcl(), factory);
  assert.deepEqual(await accept(reloaded, original), { denied: true, reason: "replay" });
  assert.equal(checkSee(reloaded, itemSoul(item.id), BOB, NOW + 30).allowed, false);
  assert.ok(!("denied" in await accept(reloaded, regrant)));
  assert.deepEqual(await accept(staleTab, revoke), { denied: true, reason: "replay" });
  assert.equal(checkSee(staleTab, itemSoul(item.id), BOB, NOW + 30).allowed, true);
  assert.ok(!("denied" in await accept(staleTab, regrant)));
  assert.ok("retracted" in await accept(reloaded, tie));
  assert.deepEqual(await accept(staleTab, regrant), { denied: true, reason: "replay" });
  assert.equal(checkSee(staleTab, itemSoul(item.id), BOB, NOW + 30).allowed, false);
});

it("keeps owner-side edits separate from recipient replay state in one browser profile", () => {
  const acl = createMemorySeeAcl(), item = nativePost(), grant = grantFor(item.id);
  admitNativePost(acl, item, ALICE_PRINCIPAL);
  applySeeGrant(acl, ALICE, grant);
  const initial = prepareGrantItemDelivery(acl, item, ALICE, grant, NOW);
  assert.ok(!("denied" in initial));
  assert.ok(!("denied" in readSigned(acl, initial, BOB, NOW)));
  cancelSee(acl, ALICE, BOB, item.id);
  assert.equal(grantsOwnedBy(acl, ALICE).length, 0);
  assert.ok("denied" in prepareGrantItemDelivery(acl, item, ALICE, grant, NOW + 1));
  const revoke = prepareGrantRetract(ALICE, grant, "item", item.id, NOW + 2);
  assert.ok(!("denied" in revoke) && "retracted" in readSigned(acl, revoke, BOB, NOW + 2));
  applySeeGrant(acl, ALICE, grant);
  assert.equal(grantsOwnedBy(acl, ALICE).length, 1);
  assert.equal(checkSee(acl, itemSoul(item.id), BOB, NOW + 3).allowed, false);
  const newer = prepareGrantItemDelivery(acl, item, ALICE, grant, NOW + 3);
  assert.ok(!("denied" in newer));
  assert.ok(!("denied" in readSigned(acl, newer, BOB, NOW + 3)));
  assert.equal(checkSee(acl, itemSoul(item.id), BOB, NOW + 3).allowed, true);
});
