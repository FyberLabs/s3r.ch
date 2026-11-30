import test from "node:test";
import { runTsxHarness } from "./test-spawn-harness.test-helpers";

test("installed s3rch registry cells are non-writable and non-configurable", () => {
  runTsxHarness("installed-runtime-registry.test.harness.ts");
});