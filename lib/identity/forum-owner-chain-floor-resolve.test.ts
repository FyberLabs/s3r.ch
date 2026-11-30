import test from "node:test";
import { runTsxHarness } from "../test-spawn-harness.test-helpers";

test("floor registry rejects a pre-planted cell and requires a configured getter", () => {
  runTsxHarness("identity/forum-owner-chain-floor-resolve.test.harness.ts");
});