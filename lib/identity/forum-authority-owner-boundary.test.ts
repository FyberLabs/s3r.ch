import assert from "node:assert/strict";
import test from "node:test";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { parseForumAuthority, forumAuthorityRowPurpose, type AuthorityKind } from "./forum-authority-records";
import { ownerSignRow } from "./forum-owner-chain";
import { seaToPrincipalKey } from "./forum-check";
import { p256 } from "@noble/curves/nist.js";

const time = 1_700_000_100;
const b64 = (x: Uint8Array | string) => Buffer.from(x).toString("base64url");
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = (n: number) => { const b = p256.getPublicKey(secret(n), false); return b64(b.slice(1, 33)) + "." + b64(b.slice(33)); };
const owner = pub(1);
const object = `need_${seaToPrincipalKey(owner)}_${"a".repeat(32)}`;
const sign = (kind: AuthorityKind, row: Record<string, unknown>, key = 1) => {
  const r = { issuedAt: time - 5, ...row, sig: "pending" };
  const p = parseForumAuthority(kind, r);
  assert.ok(p);
  const sig = ownerSignRow(secret(key), owner, forumAuthorityRowPurpose(kind, p.bytes), p.bytes, pub(key));
  assert.ok(sig);
  r.sig = sig;
  return { kind, soul: p.soul, record: r };
};

test("ownerOf answers for evaluation instants after refresh, not only the refresh second", async () => {
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const snapshot = {
    completeThrough: time,
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
    rows: [sign("object", { object, owner })],
  };
  assert.ok((await authority.refresh(snapshot, time)).ok);
  assert.equal(authority.graph.ownerOf(object, time), owner);
  assert.equal(authority.graph.ownerOf(object, time + 1), owner);
  assert.equal(authority.graph.ownerOf(object, time - 1), undefined);
});