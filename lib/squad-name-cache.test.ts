import assert from "node:assert/strict";
import test from "node:test";
import { createSeaPair } from "./identity/sea";
import { readForumSignature, signForumRecord } from "./forum-sign";
import { cachedSquadName, cacheSquadName } from "./squad-name-cache";
import { parseForumSquadName } from "./squad-forum-name";
import { mintSquadForumId } from "./squad-forum-mint";

test("a refreshed squad recovers a signed name scoped to its forum and signer", async () => {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
  } as Storage;
  const pair = await createSeaPair();
  const forumId = mintSquadForumId(pair.pub);
  const other = mintSquadForumId(pair.pub);
  const name = { forumId, label: "Night shift" };
  const sig = await signForumRecord(name, pair);
  assert.ok(sig);
  cacheSquadName(storage, forumId, sig);
  assert.equal(cachedSquadName(storage, other), null);
  const cached = cachedSquadName(storage, forumId);
  assert.ok(cached);
  const row = await readForumSignature(cached.sig, pair.pub);
  assert.deepEqual(parseForumSquadName(row, forumId), name);
  assert.equal(parseForumSquadName(row, other), null);
  assert.equal(await readForumSignature(cached.sig, (await createSeaPair()).pub), null);
  cacheSquadName(storage, forumId, "unsigned");
  assert.equal(cachedSquadName(storage, forumId), null);
  assert.equal(cachedSquadName(null, forumId), null);
});
