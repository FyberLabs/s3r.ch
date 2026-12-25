import assert from "node:assert/strict";
import test from "node:test";
import { p384 } from "@noble/curves/nist.js";
import { createTestForumAuthority } from "./identity/forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG, type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { ownerSignRow } from "./identity/forum-owner-chain";
import { forumAuthorityRowPurpose } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { checkForumSee } from "./identity/check";
import { seaToPrincipalKey } from "./identity/forum-check";
import { publishSquadForumAuthorityResign } from "./squad-forum-authority-resign";
import type { BotStatementSource } from "./forum-bot-statement-admission";

const b64 = (x: Uint8Array) => Buffer.from(x).toString("base64url");
const secret = (n: number) => {
  const b = new Uint8Array(48);
  b[47] = n;
  return b;
};
const pub = (n: number) => {
  const b = p384.getPublicKey(secret(n), false);
  return b64(b.slice(1, 49)) + "." + b64(b.slice(49));
};
const owner = pub(1);
const helper = pub(3);
const forum = `forum_${seaToPrincipalKey(owner)}_${"2".repeat(32)}`;
const time = 1_700_000_060;

const sign = (kind: AuthorityKind, row: Record<string, unknown>, key = 1): ForumAuthoritySnapshot["rows"][number] => {
  const r = { issuedAt: time - 40, ...row, sig: "pending" };
  const p = parseForumAuthority(kind, r);
  assert.ok(p);
  const signingPrincipal = kind === "object" ? String((row as { owner: string }).owner) : p.signer;
  const sig = ownerSignRow(secret(key), signingPrincipal, forumAuthorityRowPurpose(kind, p.bytes), p.bytes, pub(key));
  assert.ok(sig, kind);
  r.sig = sig;
  return { kind, soul: p.soul, record: r };
};

test("publishSquadForumAuthorityResign appends current-key replacements", async () => {
  const rotation = mintOwnerForumRotation({ owner: 1, prev: 1, next: 2, at: time - 30 });
  const held: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [
      sign("object", { object: forum, owner }),
      sign("see", { owner, object: forum, accessor: helper, stated: 1, hamState: 1, from: 0, until: time + 100 }),
    ],
    history: {
      completeThrough: time,
      links: [],
      accounts: [
        { principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] },
        { principal: helper, rotations: [], revocations: [], genesisEpubBindings: [] },
      ],
    },
  };
  let snapshot = structuredClone(held);
  let fence = "0";
  const source: BotStatementSource = {
    read: async () => ({ snapshot, fence }),
    append: async (_fence, rows, guard) => {
      guard();
      snapshot = { ...snapshot, rows: [...snapshot.rows, ...rows] };
      fence = String(Number(fence) + 1);
      return true;
    },
  };
  const result = await publishSquadForumAuthorityResign({
    forumId: forum,
    owner,
    writerKey: pub(2),
    secret: secret(2),
    source,
    clock: () => time,
  });
  assert.equal(result, "appended");
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  await authority.refresh(snapshot, time);
  assert.equal(authority.graph.ownerOf(forum, time), owner);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, true);
});