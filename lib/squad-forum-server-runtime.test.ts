import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

test("the client has no server session cache or signing-key module", () => {
  for (const path of ["./squad-forum-server.ts", "./identity/secret.ts"]) {
    assert.equal(existsSync(new URL(path, import.meta.url)), false);
  }
});
