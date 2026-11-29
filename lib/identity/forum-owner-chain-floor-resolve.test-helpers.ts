/** Test-only teardown for the global floor registry cell. */
export function clearRuntimeForumOwnerChainFloorStoreForTests() {
  const key = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");
  const bag = globalThis as typeof globalThis & { [key]?: { getter: unknown } };
  if (Object.prototype.hasOwnProperty.call(bag, key)) {
    const cell = bag[key];
    if (cell && typeof cell === "object") cell.getter = null;
  }
}