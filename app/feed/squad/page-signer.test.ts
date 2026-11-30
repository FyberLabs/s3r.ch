import assert from "node:assert/strict";
import test from "node:test";
import vector from "@/lib/identity/vectors/forums.json";
import { forgetUnlockedMeshPair, rememberUnlockedMeshPair } from "@/lib/identity/unlocked-mesh";
import { squadPageSignerSubscription, useSquadPageSigner } from "@/lib/use-squad-page-signer";
import type { SeaPair } from "@/lib/identity/sea";

const pair: SeaPair = { pub: vector.seaPubkey, priv: "private", epub: "encryption", epriv: "private-encryption" };

test("squadPageSignerSubscription sets pair from callback on synchronous notify", () => {
  forgetUnlockedMeshPair();
  rememberUnlockedMeshPair("saved-credential", pair);
  let captured: SeaPair | null | undefined;
  const stop = squadPageSignerSubscription(pair.pub, held => {
    captured = held;
  });
  try {
    assert.equal(captured?.pub, pair.pub);
    assert.notEqual(captured, undefined);
  } finally {
    stop();
    forgetUnlockedMeshPair();
  }
});

test("squadPageSignerSubscription matches useSquadPageSigner wiring", () => {
  assert.equal(useSquadPageSigner.length, 1);
  assert.match(squadPageSignerSubscription.toString(), /held\)/);
  assert.doesNotMatch(squadPageSignerSubscription.toString(), /signer\.current\(\)\s*\}\)/);
});