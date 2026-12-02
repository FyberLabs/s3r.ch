import test from "node:test";
import assert from "node:assert/strict";
import { mintOwnerChainRaceRotations, RACE_OWNER_KEY_N_MAX, randomOwnerKeyN } from "./forum-owner-chain-floor-race.harness";
import { forumRotationTestPub } from "./forum-rotation-test-helpers";

test("Floor race owner index stays within secret() encoding", () => {
  for (let i = 0; i < 40; i++) {
    const keyN = randomOwnerKeyN(1, RACE_OWNER_KEY_N_MAX);
    assert.ok(keyN >= 1 && keyN <= RACE_OWNER_KEY_N_MAX);
    const chain = mintOwnerChainRaceRotations(keyN, 1_700_000_000);
    assert.equal(chain.r1.seq, 1);
    assert.equal(chain.r1.principal, forumRotationTestPub(keyN));
    assert.ok(chain.rotations.length > 0);
    assert.ok(chain.forkNext);
  }
  const edge = mintOwnerChainRaceRotations(RACE_OWNER_KEY_N_MAX, 1_700_000_100);
  assert.ok(edge.r2 && edge.forkNext);
});