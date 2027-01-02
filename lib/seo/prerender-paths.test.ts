import assert from "node:assert/strict";
import test from "node:test";
import { prerenderAssetPath } from "../../scripts/prerender-static-routes.ts";

test("prerender outputs flat html files for bare-path Workers Assets routing", () => {
  assert.equal(prerenderAssetPath("/"), "dist/index.html");
  assert.equal(prerenderAssetPath("/feed"), "dist/feed.html");
  assert.equal(prerenderAssetPath("/features/security"), "dist/features/security.html");
});