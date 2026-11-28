import type { ForumOwnerChainFloor } from "./forum-owner-chain";

/** Highest verified owner-chain tip per genesis principal (withheld-suffix rollback guard). */
export class ForumOwnerChainFloorStore {
  readonly #floors = new Map<string, ForumOwnerChainFloor>();
  get(principal: string): ForumOwnerChainFloor | undefined {
    return this.#floors.get(principal);
  }
  admit(principal: string, floor: ForumOwnerChainFloor) {
    const prev = this.#floors.get(principal);
    if (prev && (floor.minSeq < prev.minSeq || floor.headId !== prev.headId && floor.minSeq === prev.minSeq)) return false;
    if (!prev || floor.minSeq > prev.minSeq || floor.headId !== prev.headId) this.#floors.set(principal, floor);
    return true;
  }
  reset() { this.#floors.clear(); }
}