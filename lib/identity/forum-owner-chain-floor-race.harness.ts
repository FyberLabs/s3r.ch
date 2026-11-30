import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { parsePrincipalId } from "sociacl-ids";
import { advanceOwnerChainFloor } from "sociacl-ids/owner-chain";
import { ownerChainContext, ownerRotateId, type ForumOwnerChainFloor } from "./forum-owner-chain";
import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { persistOwnerChainFloor } from "./forum-owner-chain-floor";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";

/** Uniform principal key index in [min, max] for race/CAS fixtures (avoids modulo bias on random bytes). */
export function randomOwnerKeyN(min: number, max: number): number {
  assert.ok(Number.isInteger(min) && Number.isInteger(max) && min <= max && max <= 65_535);
  return randomInt(min, max + 1);
}

/** PG CAS fixtures: leave headroom for successor offsets up to +11 in rotation chains. */
export const PG_RACE_OWNER_KEY_N_MAX = 65_524;

/** PG CAS fixtures: distinct principal keys on a reused CI database. */
export function randomPgRaceOwnerKeyN(): number {
  return randomOwnerKeyN(1, PG_RACE_OWNER_KEY_N_MAX);
}

export function randomRaceOwnerPub(min = 50, max = 199): string {
  return forumRotationTestPub(randomOwnerKeyN(min, max));
}

export type OwnerChainRaceScenario = Readonly<{
  owner: string;
  keyN: number;
  at: number;
  signForkRow: (owner: string) => unknown;
}>;

export function mintOwnerChainRaceRotations(keyN: number, at: number) {
  const r1 = mintOwnerForumRotation({ owner: keyN, prev: keyN, next: keyN + 1, at: at - 40, seq: 1 });
  const r2 = mintOwnerForumRotation({
    owner: keyN,
    prev: keyN + 1,
    next: keyN + 2,
    at: at - 30,
    seq: 2,
    prevId: ownerRotateId(r1),
  });
  const forkTip = mintOwnerForumRotation({
    owner: keyN,
    prev: keyN + 1,
    next: keyN + 10,
    at: at - 20,
    seq: 2,
    prevId: ownerRotateId(r1),
  });
  const forkNext = mintOwnerForumRotation({
    owner: keyN,
    prev: keyN + 10,
    next: keyN + 11,
    at: at - 10,
    seq: 3,
    prevId: ownerRotateId(forkTip),
  });
  return { r1, r2, forkTip, forkNext, rotations: [r1, forkTip, forkNext] as const };
}

/** Expected honest r2 floor after r1 is already durable (derived, not persisted). */
export function expectedHonestR2Floor(
  owner: string,
  floorR1: ForumOwnerChainFloor,
  r1: ReturnType<typeof mintOwnerForumRotation>,
  r2: ReturnType<typeof mintOwnerForumRotation>,
  at: number,
): ForumOwnerChainFloor {
  const id = parsePrincipalId(owner);
  assert.ok(id.ok);
  const advanced = advanceOwnerChainFloor(floorR1, id.value, [r1, r2], ownerChainContext(at, floorR1));
  assert.ok(advanced.ok && advanced.value);
  return advanced.value;
}

/**
 * Reproduces concurrent honest advance between the attacker's validated read and CAS (B12).
 * Keep both hooks: second readFresh (bba2cf0 double-read TOCTOU) and first advance
 * (single-read persist racing inside CAS). Dropping either could let a future regression slip past.
 */
export async function assertForkPersistLosesRaceAfterHonestAdvance(
  store: ForumOwnerChainFloorStore & { readFresh?: (owner: string) => Promise<ForumOwnerChainFloor | null> },
  owner: string,
  at: number,
  r1: ReturnType<typeof mintOwnerForumRotation>,
  r2: ReturnType<typeof mintOwnerForumRotation>,
  forkRotations: readonly unknown[],
  expectedR2: ForumOwnerChainFloor,
): Promise<void> {
  const loadFresh = async (principal: string) => {
    if (store.readFresh) return store.readFresh(principal);
    return store.get(principal);
  };
  assert.ok(await persistOwnerChainFloor(store, owner, [r1], at));
  const floorR1 = await loadFresh(owner);
  assert.ok(floorR1);
  let freshReads = 0;
  let advances = 0;
  const raced: ForumOwnerChainFloorStore = {
    get: o => store.get(o),
    async readFresh(o) {
      const value = await loadFresh(o);
      // bba2cf0 double-read TOCTOU: honest advance after the first read, before CAS.
      if (freshReads++ === 1) {
        assert.ok(await persistOwnerChainFloor(store, o, [r1, r2], at));
        return loadFresh(o);
      }
      return value;
    },
    async advance(o, prev, next) {
      // Current single-read persist: honest advance inside the attacker's first CAS.
      if (advances++ === 0) {
        assert.ok(await persistOwnerChainFloor(store, o, [r1, r2], at));
      }
      return store.advance(o, prev, next);
    },
  };
  assert.equal(await persistOwnerChainFloor(raced, owner, forkRotations, at), false);
  assert.deepEqual(await loadFresh(owner), expectedR2);
  assert.notDeepEqual(await loadFresh(owner), floorR1);
}