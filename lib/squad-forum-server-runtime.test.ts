import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("squad forum server cache stores identity digest, not raw secrets", () => {
  const source = readFileSync(fileURLToPath(new URL("./squad-forum-server.ts", import.meta.url)), "utf8");
  assert.match(source, /createHash\("sha256"\)/);
  assert.match(source, /identityDigest/);
  assert.doesNotMatch(source, /cached\?\.identity === identity/);
  assert.doesNotMatch(source, /JSON\.stringify\(\[\s*\n\s*process\.env\.S3RCH_SESSION_SIGNING_KEY[\s\S]*?\]\)/);
});