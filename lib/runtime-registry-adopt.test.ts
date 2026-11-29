import assert from "node:assert/strict";
import test from "node:test";
import { adoptRegistryCell, readRegistryCell, sealRegistryCell } from "./runtime-registry";

const KEY = Symbol.for("s3rch.test.registry.adopt.v1");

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