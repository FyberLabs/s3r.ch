import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

test("RoomAuthorityProvider starts resolving hold without a signing key", () => {
  const source = readFileSync(join(import.meta.dirname, "..", "components", "RoomAuthorityProvider.tsx"), "utf8");
  assert.match(source, /if \(observed === undefined\)/);
  assert.doesNotMatch(source, /observed === undefined && signingKey/);
});