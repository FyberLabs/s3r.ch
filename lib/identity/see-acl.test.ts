import { IDBFactory } from "fake-indexeddb";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applySeeGrant, cancelSee, checkSee } from "./check";
import {
  createMemorySeeAcl,
  grantsOwnedBy,
  isIdentitySeeGrant,
  sanitizeSeeAclSnapshot,
  readSeeAclSnapshot,
  writeSeeAclSnapshot,
  SEE_ACL_IDB_NAME,
  SEE_ACL_IDB_VERSION,
  SEE_ACL_STORE_NAME,
} from "./see-acl";
import {
  heldClaimOptions,
  heldClaimOptionsFromIndicators,
  parseGrantAccessor,
  grantWindowFromHours,
} from "./held-claims";

const ALICE = "PtETt4g7TFkGODedsMIc2hZ0LtAlUEi_QzOR03S8IdE.kJkgmszEyKIkyEOvpPTGigkNBNpemIna4vju_OgqN0A";
const BOB = "dB3VvagX2V5GJlNzIOXVUXmYMCiy-CyZ1QDF7oYk48Q.B3C0apw4X9xWc4NVSIexVI7rkSw1ulynGZX_Is1EgdM";
const CLAIM = "ens:vitalik.eth";

describe("SeeAcl dest store", () => {
  it("leaves the old graph cache on disk and hydrates only the current slot", async () => {
    const factory = new IDBFactory();
    const snapshot = { objects: [{ object: CLAIM, owner: ALICE }],
      grants: [{ claimId: CLAIM, accessor: BOB, from: 0, until: 80 }] };
    await new Promise<void>((resolve, reject) => {
      const request = factory.open(SEE_ACL_IDB_NAME, SEE_ACL_IDB_VERSION);
      request.onupgradeneeded = () => request.result.createObjectStore(SEE_ACL_STORE_NAME);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(SEE_ACL_STORE_NAME, "readwrite");
        tx.objectStore(SEE_ACL_STORE_NAME).put(snapshot, "lab");
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    assert.deepEqual(await readSeeAclSnapshot(factory), { objects: [], grants: [] });
    await writeSeeAclSnapshot(snapshot, factory);
    assert.deepEqual(await readSeeAclSnapshot(factory), snapshot);
  });

  it("snapshots IdentitySeeGrant records only — no SIWE / SEA / wrap / paper", () => {
    const acl = createMemorySeeAcl();
    acl.putObject(CLAIM, ALICE);
    applySeeGrant(acl, ALICE, { claimId: CLAIM, accessor: BOB, from: 0, until: 80 });
    const snap = acl.snapshot();
    const json = JSON.stringify(snap);
    assert.equal(json.includes("priv"), false);
    assert.equal(json.includes("epriv"), false);
    assert.equal(json.includes("seaPair"), false);
    assert.equal(json.includes("wrap"), false);
    assert.equal(json.includes("paper"), false);
    assert.equal(json.includes("siwe"), false);
    assert.equal(json.includes("walletSignature"), false);
    assert.equal(snap.grants.length, 1);
    assert.deepEqual(snap.grants[0], {
      claimId: CLAIM,
      accessor: BOB,
      from: 0,
      until: 80,
    });
  });

  it("rejects secret-bearing rows as grants", () => {
    assert.equal(isIdentitySeeGrant({ claimId: CLAIM, accessor: BOB, from: 0, until: 1 }), true);
    assert.equal(
      isIdentitySeeGrant({
        claimId: CLAIM,
        accessor: BOB,
        from: 0,
        until: 1,
        priv: "sea-priv",
      }),
      false,
    );
    const dirty = sanitizeSeeAclSnapshot({
      priv: "nope",
      objects: [{ object: CLAIM, owner: ALICE }],
      grants: [{ claimId: CLAIM, accessor: BOB, from: 0, until: 1 }],
    });
    assert.deepEqual(dirty, { objects: [], grants: [] });
  });

  it("lists grants owned by the holder and drops them on cancelSee", () => {
    const acl = createMemorySeeAcl();
    acl.putObject(CLAIM, ALICE);
    applySeeGrant(acl, ALICE, { claimId: CLAIM, accessor: BOB, from: 0, until: 80 });
    assert.equal(grantsOwnedBy(acl, ALICE).length, 1);
    cancelSee(acl, ALICE, BOB, CLAIM);
    assert.equal(grantsOwnedBy(acl, ALICE).length, 0);
    assert.equal(checkSee(acl, CLAIM, BOB, 10).allowed, false);
  });
});

describe("held claim ids and grant form", () => {
  it("uses the claim id, not s3rch/users/{wallet}/claims/…", () => {
    const options = heldClaimOptions({
      address: ALICE,
      ens: "vitalik.eth",
      unstoppable: "brad.x",
      farcaster: "dwr",
      lens: "vitalik",
      rss3: "footprint",
      email: "alice@example.com",
      phone: "+15551234567",
      kyc: "fixture:held",
    });
    assert.deepEqual(
      options.map((option) => option.id),
      [
        ALICE,
        "ens:vitalik.eth",
        "unstoppable:brad.x",
        "farcaster:dwr",
        "lens:vitalik",
        "rss3:footprint",
        "email:alice@example.com",
        "phone:+15551234567",
        "kyc:fixture:held",
      ],
    );
    for (const option of options) {
      assert.equal(option.id.includes("/claims/"), false);
    }
    const fromOverlay = heldClaimOptionsFromIndicators(ALICE, [
      "ens:vitalik.eth",
      "farcaster:dwr",
    ]);
    assert.deepEqual(
      fromOverlay.map((option) => option.id),
      [ALICE, "ens:vitalik.eth", "farcaster:dwr"],
    );
  });

  it("refuses wallet recipients and requires a positive window", () => {
    assert.equal(parseGrantAccessor(BOB), BOB);
    assert.equal(parseGrantAccessor("not-an-address"), null);
    assert.deepEqual(grantWindowFromHours(1, 100), { from: 100, until: 3700 });
    assert.equal(grantWindowFromHours(0, 100), null);
  });
});
