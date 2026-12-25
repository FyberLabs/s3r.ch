import assert from "node:assert/strict";
import test from "node:test";
import { p384 } from "@noble/curves/nist.js";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG, type ForumAuthoritySnapshot } from "./forum-authority";

type AuthorityRow = ForumAuthoritySnapshot["rows"][number];
import { mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { parseForumAuthority, type AuthorityKind, forumAuthorityRowPurpose } from "./forum-authority-records";
import { ownerSignRow } from "./forum-owner-chain";
import { signForumAuthorityRow } from "./forum-authority-sign";
import { checkForumSee } from "./check";
import { seaToPrincipalKey } from "./forum-check";
import {
  appendForumAuthorityRotationResign,
  forumAuthorityRotationResignComplete,
  planForumAuthorityRotationResign,
} from "./forum-authority-rotation-resign";
import { finishForumRotation } from "./forum-rotation-client";
import { handleForumRotation } from "../squad-forum-authority-resign";
import type { BotStatementSource } from "../forum-bot-statement-admission";
import { roomAuthorityDiagnosticsBlock, roomAuthorityReadDiagnosticsBlock } from "../room-authority-diagnostics";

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

const snapshot = (rows: ForumAuthoritySnapshot["rows"]): ForumAuthoritySnapshot => ({
  completeThrough: time,
  history: {
    completeThrough: time,
    links: [],
    accounts: [owner, helper].map(principal => ({
      principal,
      rotations: [],
      revocations: [],
      genesisEpubBindings: [],
    })),
  },
  rows,
});

const rotatedSnapshot = (rows: ForumAuthoritySnapshot["rows"]): ForumAuthoritySnapshot => {
  const rotation = mintOwnerForumRotation({ owner: 1, prev: 1, next: 2, at: time - 30 });
  return {
    ...snapshot(rows),
    history: {
      completeThrough: time,
      links: [],
      accounts: [owner, helper].map(principal => ({
        principal,
        rotations: principal === owner ? [rotation] : [],
        revocations: [],
        genesisEpubBindings: [],
      })),
    },
  };
};

test("issue #757: rotation drops forum ownership and grants until owner rows are re-signed", async () => {
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const forumObject = sign("object", { object: forum, owner });
  const see = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 1,
    hamState: 1,
    from: 0,
    until: time + 100,
  });
  const before = rotatedSnapshot([forumObject, see]);
  const failed = await authority.refresh(before, time);
  assert.ok(failed.ok);
  assert.equal(authority.graph.ownerOf(forum, time), undefined);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, false);
  assert.equal(authority.graph.principalForKey(pub(1), time), null);
  assert.equal(authority.graph.writerKey(owner, time - 40, time), null);
  assert.ok(failed.diagnostics.filter(row => row.reason === "retired-key").length >= 2);

  const currentKey = pub(2);
  assert.equal(forumAuthorityRotationResignComplete(before, owner, currentKey, time), false);
  const plan = planForumAuthorityRotationResign(before, owner, currentKey, time);
  assert.ok(plan.length >= 2);

  const signedRows: AuthorityRow[] = [];
  for (const intent of plan) {
    const sig = signForumAuthorityRow(intent.kind, intent.fields, secret(2), currentKey);
    signedRows.push({ kind: intent.kind, soul: intent.soul, record: { ...intent.fields, sig } });
  }
  const after = { ...before, rows: [...before.rows, ...signedRows] };
  const restored = await authority.refresh(after, time);
  assert.ok(restored.ok);
  assert.equal(authority.graph.ownerOf(forum, time), owner);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, true);
  assert.equal(authority.graph.principalForKey(currentKey, time), owner);
  assert.ok(forumAuthorityRotationResignComplete(after, owner, currentKey, time));
});

test("re-signing preserves a retired-key cancel together with its grant", async () => {
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const forumObject = sign("object", { object: forum, owner });
  const see = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 1,
    hamState: 1,
    from: 0,
    until: time + 100,
  });
  const cancel = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 0,
    hamState: 2,
    from: 0,
    until: time + 100,
    issuedAt: time - 39,
  });
  const held = rotatedSnapshot([forumObject, see, cancel]);
  await authority.refresh(held, time);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, false);
  const currentKey = pub(2);
  const plan = planForumAuthorityRotationResign(held, owner, currentKey, time);
  assert.ok(plan.length >= 3);
  const additions: AuthorityRow[] = [];
  for (const intent of plan) {
    const sig = signForumAuthorityRow(intent.kind, intent.fields, secret(2), currentKey);
    additions.push({ kind: intent.kind, soul: intent.soul, record: { ...intent.fields, sig } });
  }
  const after = { ...held, rows: [...held.rows, ...additions] };
  await authority.refresh(after, time);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, false);
  assert.equal(authority.graph.ownerOf(forum, time), owner);
});

test("post-rotation revocation is not undone by re-signing the retired grant", async () => {
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const forumObject = sign("object", { object: forum, owner });
  const see = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 1,
    hamState: 1,
    from: 0,
    until: time + 100,
  });
  const revoke = sign(
    "see",
    { owner, object: forum, accessor: helper, stated: 0, hamState: 2, from: 0, until: time + 100, issuedAt: time - 5 },
    2,
  );
  const held = rotatedSnapshot([forumObject, see, revoke]);
  await authority.refresh(held, time);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, false);
  const currentKey = pub(2);
  const plan = planForumAuthorityRotationResign(held, owner, currentKey, time);
  assert.ok(!plan.some(intent => intent.kind === "see" && intent.fields.stated === 1));
  assert.ok(plan.some(intent => intent.kind === "object"));
});

test("grant revoke re-grant history stays ordered after rotation re-sign", async () => {
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const forumObject = sign("object", { object: forum, owner });
  const grant = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 1,
    hamState: 1,
    from: 0,
    until: time + 100,
  });
  const revoke = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 0,
    hamState: 2,
    from: 0,
    until: time + 100,
    issuedAt: time - 39,
  });
  const restore = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 1,
    hamState: 3,
    from: 0,
    until: time + 100,
    issuedAt: time - 38,
  });
  const before = rotatedSnapshot([forumObject, grant, revoke, restore]);
  await authority.refresh(before, time);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, false);
  const currentKey = pub(2);
  const plan = planForumAuthorityRotationResign(before, owner, currentKey, time);
  const seePlans = plan.filter(intent => intent.kind === "see");
  assert.equal(seePlans.length, 3);
  const states = seePlans.map(intent => intent.fields.hamState as number);
  assert.ok(states[0] < states[1] && states[1] < states[2]);
  const signedRows: AuthorityRow[] = [];
  for (const intent of plan) {
    const sig = signForumAuthorityRow(intent.kind, intent.fields, secret(2), currentKey);
    signedRows.push({ kind: intent.kind, soul: intent.soul, record: { ...intent.fields, sig } });
  }
  const after = { ...before, rows: [...before.rows, ...signedRows] };
  await authority.refresh(after, time);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, true);
});

test("equal hamState revocation wins over grant after rotation re-sign", async () => {
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const forumObject = sign("object", { object: forum, owner });
  const grant = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 1,
    hamState: 2,
    from: 0,
    until: time + 100,
    issuedAt: time - 41,
  });
  const revoke = sign("see", {
    owner,
    object: forum,
    accessor: helper,
    stated: 0,
    hamState: 2,
    from: 0,
    until: time + 100,
    issuedAt: time - 40,
  });
  const before = rotatedSnapshot([forumObject, grant, revoke]);
  await authority.refresh(before, time);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, false);
  const currentKey = pub(2);
  const plan = planForumAuthorityRotationResign(before, owner, currentKey, time);
  const signedRows: AuthorityRow[] = [];
  for (const intent of plan) {
    const sig = signForumAuthorityRow(intent.kind, intent.fields, secret(2), currentKey);
    signedRows.push({ kind: intent.kind, soul: intent.soul, record: { ...intent.fields, sig } });
  }
  const after = { ...before, rows: [...before.rows, ...signedRows] };
  const refreshed = await authority.refresh(after, time);
  assert.ok(refreshed.ok);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, false);
});

test("publishSquadForumAuthorityResign appends current-key replacements", async () => {
  const held = rotatedSnapshot([
    sign("object", { object: forum, owner }),
    sign("see", { owner, object: forum, accessor: helper, stated: 1, hamState: 1, from: 0, until: time + 100 }),
  ]);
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
  const origin = "https://test.s3r.ch";
  const pair = { pub: pub(2), priv: b64(secret(2)), epub: "", epriv: "" };
  const send: typeof fetch = async (url, init) => {
    assert.ok(!String(init?.body).includes(pair.priv));
    const request = new Request(new URL(String(url), origin), init);
    request.headers.set("origin", origin);
    return handleForumRotation(request, {
      origin, source, authenticate: async () => ({ key: pair.pub }), clock: () => time,
    });
  };
  let reads = 0;
  const delayed: typeof fetch = async (url, init) => {
    const response = await send(url, init);
    if (++reads !== 1) return response;
    const view = await response.json();
    // Force a second fresh fetch after review without changing the signed history.
    return Response.json({ ...view, completeThrough: time - 1 });
  };
  const finish = () => finishForumRotation(owner, pair, AbortSignal.timeout(5000), () => {}, async () => true, delayed);
  await assert.rejects(finishForumRotation(helper, pair, AbortSignal.timeout(5000), () => {}, async () => true, send));
  await assert.rejects(finishForumRotation(owner, pair, AbortSignal.timeout(5000), () => {}, async details => {
    assert.ok(details.includes(helper));
    return false;
  }, send), /declined/);
  assert.equal(fence, "0");
  await finish();
  assert.equal(reads, 3);
  await finish();
  assert.equal(fence, "1");
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const refreshed = await authority.refresh(snapshot, time);
  assert.ok(refreshed.ok);
  assert.equal(authority.graph.ownerOf(forum, time), owner);
  assert.equal(checkForumSee(authority.graph, forum, helper, time).allowed, true);
  assert.equal(roomAuthorityDiagnosticsBlock(refreshed.diagnostics, snapshot, authority.graph, forum, time), false);
  assert.equal(roomAuthorityReadDiagnosticsBlock(refreshed.diagnostics, snapshot, authority.graph, time), false);
});

test("appendForumAuthorityRotationResign is idempotent", async () => {
  const held = rotatedSnapshot([
    sign("object", { object: forum, owner }),
    sign("see", { owner, object: forum, accessor: helper, stated: 1, hamState: 1, from: 0, until: time + 100 }),
  ]);
  const currentKey = pub(2);
  let appended = 0;
  const rows: AuthorityRow[] = [...held.rows];
  const signRow = async (intent: { kind: AuthorityKind; soul: string; fields: Record<string, unknown> }) => {
    const sig = signForumAuthorityRow(intent.kind, intent.fields, secret(2), currentKey);
    return { kind: intent.kind, soul: intent.soul, record: { ...intent.fields, sig } };
  };
  const first = await appendForumAuthorityRotationResign({
    snapshot: { ...held, rows },
    fence: "1",
    principal: owner,
    currentKey,
    at: time,
    sign: signRow,
    append: async (_fence, additions, guard) => {
      guard();
      appended++;
      rows.push(...additions);
      return true;
    },
    signal: AbortSignal.timeout(1000),
  });
  assert.equal(first, "appended");
  const second = await appendForumAuthorityRotationResign({
    snapshot: { ...held, rows },
    fence: "2",
    principal: owner,
    currentKey,
    at: time,
    sign: signRow,
    append: async () => {
      appended++;
      return true;
    },
    signal: AbortSignal.timeout(1000),
  });
  assert.equal(second, "complete");
  assert.equal(appended, 1);
});