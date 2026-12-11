import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  composeNativePost,
  admitNativePost,
  prepareShareIntoMesh,
  prepareUnshareIntoMesh,
} from "./compose";
import { fromGunNode, toGunNode, isFeedSource, FEED_SOURCES, type FeedItem } from "./feed-types";
import {
  admitFeedNode,
  applySeeGrant,
  cancelSee,
  checkSee,
  itemSoul,
} from "./identity/check";
import { createMemorySeeAcl } from "./identity/see-acl";
import { itemsForTab } from "./feed-tabs";
import { principalFromPubkey } from "./identity/session-keys";

const ALICE = "qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
const BOB = "CNmZBXuj0tlpJgBFxVuX8IkCWVmm9DTWUdIH0Z-5bp5P4Ohuvg5k-FuWqcdSld9h.joDx-lsbPO23v-jf_W26dLJ12HW8bMQ-kE5QXyVqtCVf_UPpTTniLWFQHnAKlA6A";
const ALICE_PRINCIPAL = principalFromPubkey(ALICE)!;
const BOB_PRINCIPAL = principalFromPubkey(BOB)!;
const NOW = 1_700_000_000;

function seedItem() {
  return {
    id: "rss3:act/1",
    source: "rss3" as const,
    kind: "social",
    author: "alice",
    body: "seed row",
    ts: NOW - 10,
    permalink: "https://example.com/seed",
    tags: ["social", "farcaster"],
    provenance: "rss3:gi:public",
  };
}

function ingestItem() {
  return {
    id: "rss:https://me.example/feed.xml#1",
    source: "rss" as const,
    kind: "rss",
    author: "me",
    body: "overlay pull",
    ts: NOW - 5,
    permalink: "https://me.example/1",
    tags: ["rss", "user"],
    provenance: "rss:https://me.example/feed.xml",
  };
}

describe("FeedSource s3rch", () => {
  it("is a feed source; existing sources still listed", () => {
    assert.equal(isFeedSource("s3rch"), true);
    for (const source of [
      "rss3",
      "rss",
      "atom",
      "farcaster",
      "atproto",
      "activitypub",
      "nostr",
    ] as const) {
      assert.equal(isFeedSource(source), true);
      assert.ok(FEED_SOURCES.includes(source));
    }
    assert.equal(isFeedSource("kyc"), false);
  });

  it("toGunNode / fromGunNode round-trip a native post", () => {
    const item = composeNativePost({
      body: "hello mine",
      address: ALICE_PRINCIPAL,
      tags: ["Lab", "lab"],
      nowSeconds: NOW,
      entropy: "ab12cd",
    });
    assert.ok(item);
    const node = toGunNode(item);
    assert.equal(node.source, "s3rch");
    assert.equal(node.tags, "lab,user,s3rch");
    assert.equal(node.v, 1);
    const back = fromGunNode(node);
    assert.deepEqual(back, item);
    assert.equal(fromGunNode({ ...node, v: undefined })?.id, item.id);
    assert.equal(fromGunNode({ ...node, v: 2 }), null);
    assert.equal(fromGunNode({ ...node, unshared: 1 }), null);
    assert.equal(fromGunNode({ ...node, unshared: 2 }), null);
    const kept = [fromGunNode(node), fromGunNode({ ...node, v: 2 })].filter(
      (row): row is NonNullable<typeof row> => row !== null,
    );
    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.id, item.id);
  });
});

describe("composeNativePost", () => {
  it("builds a valid native item", () => {
    const item = composeNativePost({
      body: "  a note  ",
      address: ALICE_PRINCIPAL,
      tags: ["mesh"],
      nowSeconds: NOW,
      entropy: "deadbeef",
    });
    assert.ok(item);
    assert.equal(item.source, "s3rch");
    assert.equal(item.kind, "post");
    assert.equal(item.author, ALICE);
    assert.equal(item.body, "a note");
    assert.equal(item.ts, NOW);
    assert.equal(item.permalink, "");
    assert.equal(item.provenance, `s3rch:native:${ALICE}`);
    assert.equal(item.id, `s3rch:post:${ALICE}:${NOW}:deadbeef`);
    assert.deepEqual(item.tags, ["mesh", "user", "s3rch"]);
    assert.equal(item.v, 1);
  });

  it("rejects an empty body", () => {
    assert.equal(
      composeNativePost({ body: "", address: ALICE_PRINCIPAL, entropy: "aa" }),
      null,
    );
    assert.equal(
      composeNativePost({ body: "   ", address: ALICE_PRINCIPAL, entropy: "aa" }),
      null,
    );
  });

  it("rejects a bad address", () => {
    assert.equal(
      composeNativePost({ body: "hi", address: "not-an-address" as typeof ALICE_PRINCIPAL, entropy: "aa" }),
      null,
    );
  });
});

describe("admit before overlay / share", () => {
  it("admitFeedNode is required before overlay register / share put", () => {
    const acl = createMemorySeeAcl();
    const item = composeNativePost({
      body: "hold this",
      address: ALICE_PRINCIPAL,
      nowSeconds: NOW,
      entropy: "cafebabe",
    });
    assert.ok(item);

    const garbage = admitNativePost(acl, { ...item, id: "" }, ALICE_PRINCIPAL);
    assert.deepEqual(garbage, { denied: true });
    assert.equal(acl.hasObject(itemSoul(item.id), 1000), false);

    const registered = admitNativePost(acl, item, ALICE_PRINCIPAL);
    assert.ok(!("denied" in registered));
    assert.equal(registered.object, itemSoul(item.id));
    assert.equal(acl.hasObject(itemSoul(item.id), 1000), true);

    const deniedShare = prepareShareIntoMesh(acl, { ...item, id: "" }, ALICE_PRINCIPAL);
    assert.deepEqual(deniedShare, { denied: true });

    const share = prepareShareIntoMesh(acl, item, ALICE_PRINCIPAL);
    assert.ok(!("denied" in share));
    assert.equal(share.key, item.id.replace(/[.#$[\]]/g, "_"));
    assert.equal(share.node.source, "s3rch");
    assert.equal(share.node.body, item.body);
    assert.equal(share.node.unshared, null);
  });

  it("prepareUnshareIntoMesh is own-only and does not revoke see", () => {
    const acl = createMemorySeeAcl();
    const item = composeNativePost({
      body: "retract me",
      address: ALICE_PRINCIPAL,
      nowSeconds: NOW,
      entropy: "unsh1",
    });
    assert.ok(item);
    admitNativePost(acl, item, ALICE_PRINCIPAL);
    applySeeGrant(acl, ALICE, {
      claimId: item.id,
      accessor: BOB,
      from: 0,
      until: NOW + 60,
    });
    assert.equal(checkSee(acl, itemSoul(item.id), BOB, NOW).allowed, true);

    const denied = prepareUnshareIntoMesh(acl, item, BOB_PRINCIPAL);
    assert.deepEqual(denied, { denied: true });

    const unshare = prepareUnshareIntoMesh(acl, item, ALICE_PRINCIPAL, NOW + 5);
    assert.ok(!("denied" in unshare));
    assert.equal(unshare.key, item.id.replace(/[.#$[\]]/g, "_"));
    assert.equal(unshare.tombstone.unshared, 1);
    assert.equal(unshare.tombstone.v, 1);
    assert.equal(unshare.tombstone.body, null);
    assert.equal(fromGunNode(unshare.tombstone), null);
    assert.equal(checkSee(acl, itemSoul(item.id), BOB, NOW).allowed, true);
    cancelSee(acl, ALICE, BOB, itemSoul(item.id));
    assert.equal(checkSee(acl, itemSoul(item.id), BOB, NOW).allowed, false);
  });

  it("direct admitFeedNode still gates a native node", () => {
    const acl = createMemorySeeAcl();
    const item = composeNativePost({
      body: "gated",
      address: ALICE_PRINCIPAL,
      nowSeconds: NOW,
      entropy: "00ff",
    });
    assert.ok(item);
    const denied = admitFeedNode(acl, toGunNode({ ...item, id: "" }), ALICE);
    assert.deepEqual(denied, { denied: true });
    const ok = admitFeedNode(acl, toGunNode(item), ALICE);
    assert.deepEqual(ok, { object: itemSoul(item.id) });
  });
});

describe("Public / Mine filters", () => {
  it("Public excludes unshared native posts; Mine includes native + ingest", () => {
    const native = composeNativePost({
      body: "still mine",
      address: ALICE_PRINCIPAL,
      nowSeconds: NOW,
      entropy: "aabbcc",
    });
    assert.ok(native);
    const seed = [seedItem()];
    const overlay = [native, ingestItem()];

    const pub = itemsForTab("public", seed, overlay);
    assert.equal(pub.some((row) => row.id === native.id), false);
    assert.equal(pub.some((row) => row.id === seed[0].id), true);

    const mine = itemsForTab("mine", seed, overlay);
    assert.equal(mine.some((row) => row.id === native.id), true);
    assert.equal(mine.some((row) => row.id === ingestItem().id), true);
    assert.equal(mine.some((row) => row.id === seed[0].id), false);

    const afterShare = itemsForTab("public", [...seed, native], overlay);
    assert.equal(afterShare.some((row) => row.id === native.id), true);

    assert.equal(itemsForTab("network", seed, overlay, []).length, 0);
    assert.equal(
      itemsForTab("network", [...seed, native], overlay, [native]).some(
        (row) => row.id === native.id,
      ),
      true,
    );
    assert.equal(
      itemsForTab("network", [...seed, native], overlay, [native]).some(
        (row) => row.id === ingestItem().id,
      ),
      false,
    );
  });
});

describe("Check see on a native post", () => {
  it("owner vs grant vs missing on a post object", () => {
    const acl = createMemorySeeAcl();
    const item = composeNativePost({
      body: "granted later",
      address: ALICE_PRINCIPAL,
      nowSeconds: NOW,
      entropy: "11",
    });
    assert.ok(item);
    assert.deepEqual(admitNativePost(acl, item, ALICE_PRINCIPAL), {
      item,
      object: itemSoul(item.id),
    });
    const object = itemSoul(item.id);
    assert.equal(checkSee(acl, object, ALICE, NOW).allowed, true);
    assert.equal(checkSee(acl, object, ALICE, NOW).reason, "owner");
    const missing = checkSee(acl, object, BOB, NOW);
    assert.equal(missing.allowed, false);
    assert.equal(missing.reason, "missing-grant");

    applySeeGrant(acl, ALICE, {
      claimId: item.id,
      accessor: BOB,
      from: NOW,
      until: NOW + 60,
    });
    const granted = checkSee(acl, object, BOB, NOW);
    assert.equal(granted.allowed, true);
    assert.equal(granted.reason, "see-grant");
  });

  it("applySeeGrant on a post is not a public share", () => {
    const acl = createMemorySeeAcl();
    const item = composeNativePost({
      body: "grant ≠ publish",
      address: ALICE_PRINCIPAL,
      nowSeconds: NOW,
      entropy: "22",
    });
    assert.ok(item);
    admitNativePost(acl, item, ALICE_PRINCIPAL);
    applySeeGrant(acl, ALICE, {
      claimId: item.id,
      accessor: BOB,
      from: 0,
      until: NOW + 1,
    });

    const seed: FeedItem[] = [];
    const overlay = [item];
    assert.equal(itemsForTab("public", seed, overlay).length, 0);
    assert.equal(itemsForTab("mine", seed, overlay)[0]?.id, item.id);
    assert.equal(checkSee(acl, itemSoul(item.id), BOB, NOW).allowed, true);

    const share = prepareShareIntoMesh(acl, item, ALICE_PRINCIPAL);
    assert.ok(!("denied" in share));
    seed.push(item);
    assert.equal(itemsForTab("public", seed, overlay)[0]?.id, item.id);
  });
});
