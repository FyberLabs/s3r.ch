import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { blobConflict, type IdentityBlobClient } from "../identity-blob.cjs";
import { BlobForumStore, FORUM_BLOB, initializeForumStore } from "../lib/forum-blob";
import { writeNightlyCaseResults } from "./nightly-case-results.mjs";
import { emptyForumFile, openForum } from "../lib/forum";

if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "schedule" ||
    process.env.GITHUB_WORKFLOW_REF !== "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main" ||
    process.env.NIGHTLY_SUITE !== "s3rch-web-canary") throw Error("Scheduled web canary required");

async function main() {
  const root = process.argv[2];
  assert.ok(root?.startsWith("/") && root !== process.cwd(), "distinct baseline source required");
  const oldStore: typeof import("../lib/forum-blob") = await import(pathToFileURL(join(root, "lib/forum-blob.ts")).href);
  const oldForum: typeof import("../lib/forum") = await import(pathToFileURL(join(root, "lib/forum.ts")).href);
  const owner = "qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
  const documents = new Map<string, { text: string; etag: string }>();
  let etag = 0;
  const blob: IdentityBlobClient = {
    assertReachable() {},
    download(name) {
      const record = documents.get(name);
      return record ? { found: true, ...record } : { found: false };
    },
    upload(name, text, conditions) {
      const current = documents.get(name);
      if (current ? conditions.ifMatch !== current.etag : conditions.ifNoneMatch !== "*") throw blobConflict();
      const record = { text, etag: String(++etag) };
      documents.set(name, record);
      return { etag: record.etag };
    },
  };
  initializeForumStore(blob, [owner]);
  const sameStore = oldStore.FORUM_BLOB === FORUM_BLOB;
  if (!sameStore) {
    const fixture = { schema: 1, admittedOwners: [owner], forum: oldForum.emptyForumFile(), snapshots: [] };
    blob.upload(oldStore.FORUM_BLOB, JSON.stringify(fixture), { ifNoneMatch: "*" });
    assert.deepEqual(new BlobForumStore(blob).load(), { ok: true, file: emptyForumFile() });
  }
  const baseline = oldForum.openForum(new oldStore.BlobForumStore(blob));
  const candidate = openForum(new BlobForumStore(blob));
  const initial = baseline.registerBot({ owner, label: "baseline", entropy: "0101" });
  assert.ok(!("denied" in initial));
  const updated = candidate.registerBot({ owner, label: "candidate", entropy: "0202" });
  assert.ok(!("denied" in updated));
  const restored = new oldStore.BlobForumStore(blob).load();
  const next = new BlobForumStore(blob).load();
  assert.ok(restored.ok && next.ok);
  const both = [initial.bot.id, updated.bot.id];
  assert.deepEqual(new Set(restored.file.bots.map(bot => bot.id)), new Set(sameStore ? both : [initial.bot.id]));
  assert.deepEqual(new Set(next.file.bots.map(bot => bot.id)), new Set(sameStore ? both : [updated.bot.id]));
}

const report = (status: "passed" | "failed") => writeNightlyCaseResults({
  suite: "s3rch-forum-canary", expectedCases: ["forum-round-trip"],
  cases: [{ name: "forum-round-trip", status }],
});
void main().then(() => report("passed"), () => {
  report("failed");
  console.error("Forum canary compatibility failed");
  process.exitCode = 1;
});
