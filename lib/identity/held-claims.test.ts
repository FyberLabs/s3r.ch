import assert from "node:assert/strict";
import test from "node:test";
import { normalizeEmailTarget } from "./held-claims";

test("email claim targets require one address separator and a dot inside the domain", () => {
  assert.equal(normalizeEmailTarget("  User@Dept.Example.ORG "), "user@dept.example.org");
  for (const invalid of ["@example.org", "a@@example.org", "a@.org", "a@example.", "a@ex ample.org"]) {
    assert.equal(normalizeEmailTarget(invalid), null);
  }
});
