import test from "node:test";
import assert from "node:assert/strict";
import { pendingCapture, restoreCapture } from "./capture-grant";

test("ambiguous consent keeps its revocation handle and expiry but cannot capture", () => {
  const grant = pendingCapture(null, 100);
  const saved = restoreCapture(JSON.stringify(grant), 120);
  assert.equal(saved?.confirmed, false);
  assert.deepEqual(pendingCapture(saved, 150), grant);
  assert.equal(restoreCapture(JSON.stringify({ ...grant, confirmed: true }), 180)?.confirmed, true);
  assert.equal(restoreCapture(JSON.stringify(grant), 400), null);
  assert.notEqual(pendingCapture(saved, 400).id, grant.id);
  assert.equal(restoreCapture("invalid", 120), null);
});
