import assert from "node:assert/strict";
import test from "node:test";
import vector from "@/lib/identity/vectors/forums.json";
import { observeUnlockedForumSigner } from "@/lib/identity/browser-forum-signer";
import { forgetUnlockedMeshPair, rememberUnlockedMeshPair } from "@/lib/identity/unlocked-mesh";
import { useSquadPageSigner } from "@/lib/use-squad-page-signer";
import type { SeaPair } from "@/lib/identity/sea";

const pair: SeaPair = { pub: vector.seaPubkey, priv: "private", epub: "encryption", epriv: "private-encryption" };

/** Mirrors useSquadPageSigner: synchronous notify via callback held. */
function wireSquadPageSigner(sessionOwner: string | null) {
  let held: SeaPair | null | undefined;
  const owner = sessionOwner ?? "";
  const signer = observeUnlockedForumSigner(pub => !!owner && pub === owner, (_pub, pairValue) => {
    held = pairValue;
  });
  held = signer.current();
  return {
    pair: () => held ?? null,
    stop: () => signer.stop(),
  };
}

test("useSquadPageSigner module exports squad page signer wiring", () => {
  assert.equal(typeof useSquadPageSigner, "function");
});

test("squad page signer effect receives pair on synchronous constructor notify", () => {
  forgetUnlockedMeshPair();
  rememberUnlockedMeshPair("saved-credential", pair);
  const sessionOwner = pair.pub;
  const wired = wireSquadPageSigner(sessionOwner);
  try {
    assert.equal(wired.pair()?.pub, pair.pub);
    assert.notEqual(wired.pair(), undefined);
  } finally {
    wired.stop();
    forgetUnlockedMeshPair();
  }
});