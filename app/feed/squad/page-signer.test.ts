import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vector from "@/lib/identity/vectors/forums.json";
import { observeUnlockedForumSigner } from "@/lib/identity/browser-forum-signer";
import { forgetUnlockedMeshPair, rememberUnlockedMeshPair } from "@/lib/identity/unlocked-mesh";
import type { SeaPair } from "@/lib/identity/sea";

const pair: SeaPair = { pub: vector.seaPubkey, priv: "private", epub: "encryption", epriv: "private-encryption" };

/** Mirrors app/feed/squad/page.tsx useEffect signer wiring (lines 23-29). */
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

test("squad page wires synchronous notify via callback held, not signer.current in callback", () => {
  const source = readFileSync("app/feed/squad/page.tsx", "utf8");
  assert.match(source, /observeUnlockedForumSigner\([^)]+\(_pub, held\)\s*=>\s*\{\s*setPair\(held\)/);
  assert.doesNotMatch(source, /signer!\.current\(\)/);
  assert.doesNotMatch(source, /signer\.current\(\)\s*\}\)/);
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
