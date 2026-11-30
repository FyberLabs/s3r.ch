import assert from "node:assert/strict";
import test from "node:test";
import { adoptRegistryCell, readRegistryCell, sealRegistryCell } from "./runtime-registry";

const KEY = Symbol.for("s3rch.test.registry.adopt.v1");

test("pre-planted registry cell without module brand is rejected", () => {
  const KEY = Symbol.for("s3rch.test.registry.foreign.v1");
  const foreign = { value: "planted" as string | null };
  const bag = globalThis as Record<symbol, unknown>;
  Object.defineProperty(bag, KEY, { value: foreign, writable: false, configurable: true, enumerable: false });
  const local = { value: null as string | null };
  assert.throws(
    () => adoptRegistryCell(KEY, local, cell => typeof cell === "object" && "value" in cell, "planted"),
    /planted/,
  );
  delete bag[KEY];
});

test("duplicate module bundles adopt a well-formed branded registry cell", () => {
  const localA = { value: null as string | null };
  const adoptedA = adoptRegistryCell(
    KEY,
    localA,
    cell => typeof cell === "object" && "value" in cell,
    "planted",
  );
  adoptedA.value = "live";
  sealRegistryCell(adoptedA);
  const localB = { value: null as string | null };
  const adoptedB = adoptRegistryCell(
    KEY,
    localB,
    cell => typeof cell === "object" && "value" in cell,
    "planted",
  );
  assert.equal(adoptedB, adoptedA);
  assert.equal(readRegistryCell<{ value: string | null }>(KEY)?.value, "live");
});