import assert from "node:assert/strict";
import { test } from "node:test";
import { p384 } from "@noble/curves/nist.js";
import { createReplacementGrantOutbox } from "./delegation-replacement-grants";
import { createCancellationReconciler } from "./delegation-reconcile";
import { createDelegationInventory } from "./delegation-inventory";
import { createCancellationOutbox } from "./delegation-outbox";
import { createInventoryBoundOutbox } from "./delegation-bound-outbox";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { recoveryId } from "./identity/forum-recovery-records";
import { seaToPrincipalKey } from "./identity/forum-check";
import { FORUM_AUTHORITY_CONFIG, type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { createTestForumAuthority, memoryFloorStore } from "./identity/forum-authority.test-helpers";
const secret = (n: number) => { const b = new Uint8Array(48); b[47] = n; return b; };
const pub = (n: number) => { const k = p384.getPublicKey(secret(n), false); return Buffer.from(k.slice(1, 49)).toString("base64url") + "." + Buffer.from(k.slice(49)).toString("base64url"); };
const owner = pub(1), agent = pub(2), at = 1700000060, operationId = "a".repeat(32);
const object = (kind: string, tail = "1") => `${kind}_${seaToPrincipalKey(owner)}_${tail.repeat(32)}`;
const forum = object("forum"), destination = object("need"), set = object("set");
type Row = ForumAuthoritySnapshot["rows"][number];
function sign(kind: AuthorityKind, fields: object, key = 1): Row {
  const record = { issuedAt: at - 10, ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, record); assert.ok(parsed);
  record.sig = signForumAuthorityRow(kind, record, secret(key), pub(key));
  return { kind, soul: parsed.soul, record };
}
const ownership = (target = destination) => sign("object", { owner, object: target });
const grant = (kind: "see" | "post", stated = 0, hamState = 2, target = destination, accessor = agent) =>
  sign(kind, { owner, object: target, accessor, stated, hamState, from: at - 20, until: at + 100 });
const group = (member = agent, key = 2) => [
  sign("membership", { role: "member", predicate: "same-group", set, member, setOwner: owner, stated: 1, hamState: 1, cancels: [] }, key),
  sign("membership", { role: "set", predicate: "same-group", set, member, setOwner: owner, stated: 1, hamState: 1, cancels: [] }),
  sign("object-set", { owner, object: destination, predicate: "same-group", set, stated: 1, hamState: 1, cancels: [] }),
];
async function harness(destinations = [destination], subject = agent, replacement?: string, cancellationRows?: Row[]) {
  const floor = memoryFloorStore();
  const forumAuthority = (config: typeof FORUM_AUTHORITY_CONFIG, clock: () => number) => createTestForumAuthority(config, clock, floor);
  let state: { text: string; etag: string } | null = null, revision = 0, now = at;
  const inventory = createDelegationInventory({ async read() { return state; }, async compareAndSwap(etag, text) {
    if ((state?.etag ?? null) !== etag) return false; state = { text, etag: String(++revision) }; return true;
  } });
  await inventory.initialize(destinations); await inventory.freeze(operationId);
  const records = cancellationRows ?? [grant("post", 0, 2, destination, subject), grant("see", 0, 2, destination, subject)];
  const documents = new Map<string, string>();
  const outbox = createInventoryBoundOutbox(inventory, createCancellationOutbox({ async read(id) { return documents.get(id) ?? null; }, async create(id, text) { if (!documents.has(id)) documents.set(id, text); } }), { forum, agent: subject });
  const envelopes = records.map(r => ({ kind: r.kind, soul: r.soul, recordJson: JSON.stringify(r.record) }));
  if (replacement) await outbox.prepareReassignment(operationId, replacement, envelopes);
  else await outbox.prepare(operationId, envelopes);
  let snapshot: ForumAuthoritySnapshot = { completeThrough: at, rows: [ownership(), ...records],
    history: { completeThrough: at, links: [], accounts: [owner, agent].map(principal => ({ principal, rotations: [], revocations: [], genesisEpubBindings: [] })) } };
  const config = FORUM_AUTHORITY_CONFIG;
  const reconciler = createCancellationReconciler({
    inventory,
    outbox,
    config,
    clock: () => now,
    source: async () => snapshot,
    forumAuthority,
  });
  return { reconciler, records, outbox, inventory, config, documents, get snapshot() { return snapshot; }, set snapshot(value) { snapshot = value; }, tick() { now++; } };
}
test("exact verified cancellations reconcile ACL access without completing reassignment", async () => {
  const h = await harness();
  const result = await h.reconciler.reconcile(operationId);
  assert.ok(result.ok, JSON.stringify(result)); assert.equal(result.status, "acl-reconciled");
  assert.equal(result.evaluatedAt, at); assert.equal("assignmentComplete" in result, false);
});
for (const path of ["post", "see", "group"] as const) test(`surviving ${path} access blocks reconciliation`, async () => {
  const h = await harness(); h.snapshot = { ...h.snapshot, rows: [...h.snapshot.rows, ...(path === "group" ? group() : [grant(path, 1, 3)])] };
  assert.deepEqual(await h.reconciler.reconcile(operationId), { ok: false, reason: "access-remains" });
});
test("an absent saved cancellation cannot be replaced by missing grant state", async () => {
  const h = await harness(); h.snapshot = { ...h.snapshot, rows: [ownership(), h.records[0]] };
  assert.deepEqual(await h.reconciler.reconcile(operationId), { ok: false, reason: "missing-exact-cancellation" });
});
test("every frozen destination requires ownership evidence", async () => {
  const h = await harness([destination, object("need", "2")]);
  assert.deepEqual(await h.reconciler.reconcile(operationId), { ok: false, reason: "missing-destination-authority" });
});
test("an agent's ownership cannot be revoked by canceling grants", async () => {
  const h = await harness([destination], owner);
  assert.deepEqual(await h.reconciler.reconcile(operationId), { ok: false, reason: "access-remains" });
});
test("forged evidence and incomplete history never establish cancellation", async () => {
  const h = await harness(), original = h.snapshot;
  h.snapshot = { ...original, rows: original.rows.map(row => row === h.records[0]
    ? { ...row, record: { ...(row.record as object), sig: "forged" } } : row) };
  assert.deepEqual(await h.reconciler.reconcile(operationId), { ok: false, reason: "unverified-authority" });
  h.snapshot = { ...original, completeThrough: at - 1, history: { ...original.history, completeThrough: at - 1 } };
  assert.deepEqual(await h.reconciler.reconcile(operationId), { ok: false, reason: "unverified-authority" });
});
test("clock expiry during final storage verification invalidates the result", async () => {
  const h = await harness(); let loads = 0;
  const r = createCancellationReconciler({ inventory: h.inventory, config: h.config, clock: () => at + (loads > 1 ? 1 : 0), source: async () => h.snapshot,
    outbox: { async load(id) { loads++; return h.outbox.load(id); } } });
  assert.deepEqual(await r.reconcile(operationId), { ok: false, reason: "stale-evaluation" });
});
test("storage loss after proof verification cannot return success", async () => {
  const h = await harness(); let loads = 0;
  const r = createCancellationReconciler({ inventory: h.inventory, config: h.config, clock: () => at, source: async () => h.snapshot,
    outbox: { async load(id) { if (++loads > 1) h.documents.clear(); return h.outbox.load(id); } } });
  assert.deepEqual(await r.reconcile(operationId), { ok: false, reason: "operation-changed" });
});

const replacement = pub(3);
async function reassignmentHarness(window?: { from: number; until: number }) {
  const h = await harness([destination], agent, replacement);
  const documents = new Map<string, string>();
  const plans = createReplacementGrantOutbox({ inventory: h.inventory, outbox: h.outbox,
    store: { async read(id) { return documents.get(id) ?? null; }, async create(id, text) { if (!documents.has(id)) documents.set(id, text); } } });
  const grants = (["post", "see"] as const).map(kind => {
    const row = grant(kind, 1, 4, destination, replacement);
    return window ? sign(kind, { ...row.record as object, ...window }) : row;
  });
  const plan = await plans.prepare(operationId, replacement, grants.map(r => ({ kind: r.kind, soul: r.soul, recordJson: JSON.stringify(r.record) })));
  h.snapshot = { ...h.snapshot, rows: [...h.snapshot.rows, ...grants], history: { ...h.snapshot.history,
    accounts: [...h.snapshot.history.accounts, { principal: replacement, rotations: [], revocations: [], genesisEpubBindings: [] }] } };
  const input = { inventory: h.inventory, outbox: h.outbox, replacementGrants: plans, config: h.config, clock: () => at, source: async () => h.snapshot };
  return { h, plans, plan, grants, documents, input, reconciler: createCancellationReconciler(input) };
}
test("reassignment checks old and replacement access in one authenticated snapshot", async () => {
  const r = await reassignmentHarness(); let calls = 0;
  const reconciler = createCancellationReconciler({ ...r.input, source: async () => { calls++; return r.h.snapshot; } });
  const result = await reconciler.reconcileReassignment(operationId, replacement);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.status, "reassignment-access-reconciled");
  if (result.status === "reassignment-access-reconciled") { assert.equal(result.replacement, replacement); assert.equal(result.checkedGrants, 2); }
  assert.equal(calls, 1); assert.equal("assignmentComplete" in result, false);
});
test("partial replacement publication cannot pass on old-access cancellation alone", async () => {
  const r = await reassignmentHarness();
  r.h.snapshot = { ...r.h.snapshot, rows: r.h.snapshot.rows.filter(row => row !== r.grants[1]) };
  assert.equal((await r.reconciler.reconcile(operationId)).ok, true);
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "missing-exact-replacement-grant" });
});
for (const kind of ["see", "post"] as const) test(`a newer ${kind} cancellation blocks replacement access`, async () => {
  const r = await reassignmentHarness();
  r.h.snapshot = { ...r.h.snapshot, rows: [...r.h.snapshot.rows, grant(kind, 0, 5, destination, replacement)] };
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "replacement-access-missing" });
});
test("a different effective grant cannot replace exact saved evidence", async () => {
  const r = await reassignmentHarness();
  r.h.snapshot = { ...r.h.snapshot, rows: [...r.h.snapshot.rows.filter(row => row !== r.grants[0]), grant("post", 1, 6, destination, replacement)] };
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "missing-exact-replacement-grant" });
});
test("surviving old-assignee access blocks otherwise valid replacement grants", async () => {
  const r = await reassignmentHarness(); r.h.snapshot = { ...r.h.snapshot, rows: [...r.h.snapshot.rows, ...group()] };
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "access-remains" });
});
test("forged replacement evidence and missing owner history fail closed", async () => {
  const r = await reassignmentHarness(), original = r.h.snapshot;
  r.h.snapshot = { ...original, rows: original.rows.map(row => row === r.grants[0] ? { ...row, record: { ...row.record as object, sig: "forged" } } : row) };
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "unverified-authority" });
  // Missing owner history invalidates both grants and their object authority.
  r.h.snapshot = { ...original, history: { ...original.history, accounts: original.history.accounts.filter(a => a.principal !== owner) } };
  assert.equal((await r.reconciler.reconcileReassignment(operationId, replacement)).ok, false);
});
test("legacy or mismatched intent and missing plans cannot produce reassignment results", async () => {
  const legacy = await harness();
  assert.deepEqual(await legacy.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "replacement-intent-mismatch" });
  const r = await reassignmentHarness();
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, pub(4)), { ok: false, reason: "replacement-intent-mismatch" });
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, undefined as unknown as string), { ok: false, reason: "invalid-replacement" });
  r.documents.clear();
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "missing-replacement-plan" });
});
test("plan loss and clock expiry during final checks invalidate replacement results", async () => {
  const r = await reassignmentHarness(); let reads = 0;
  const reconciler = createCancellationReconciler({ ...r.input, replacementGrants: { async load(id, target) {
    if (++reads > 1) r.documents.clear(); return r.plans.load(id, target);
  } } });
  assert.deepEqual(await reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "replacement-plan-changed" });
  const fresh = await reassignmentHarness(); reads = 0;
  const expiring = createCancellationReconciler({ ...fresh.input, clock: () => at + (reads > 1 ? 1 : 0),
    replacementGrants: { async load(id, target) { reads++; return fresh.plans.load(id, target); } } });
  assert.deepEqual(await expiring.reconcileReassignment(operationId, replacement), { ok: false, reason: "stale-evaluation" });
});

test("group access cannot substitute for canceled direct replacement read access", async () => {
  const r = await reassignmentHarness();
  r.h.snapshot = { ...r.h.snapshot, rows: [...r.h.snapshot.rows, ...group(replacement, 3), grant("see", 0, 5, destination, replacement)] };
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "replacement-access-missing" });
});
for (const window of [{ from: at - 20, until: at }, { from: at + 1, until: at + 100 }]) {
  test(`saved replacement windows must be active: ${JSON.stringify(window)}`, async () => {
    const r = await reassignmentHarness(window);
    // Newer effective rows must not disguise an expired/not-yet-active saved plan.
    r.h.snapshot = { ...r.h.snapshot, rows: [...r.h.snapshot.rows,
      grant("post", 1, 8, destination, replacement), grant("see", 1, 8, destination, replacement)] };
    assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "replacement-access-missing" });
  });
}

function unpublish(r: Awaited<ReturnType<typeof reassignmentHarness>>) {
  r.h.snapshot = { ...r.h.snapshot, rows: r.h.snapshot.rows.filter(row => !r.grants.includes(row)) };
}
test("preflight validates unpublished saved grants without claiming durable publication", async () => {
  const r = await reassignmentHarness(); unpublish(r);
  const before = JSON.stringify(r.h.snapshot);
  const result = await r.reconciler.preflightReplacement(operationId, replacement);
  assert.ok(result.ok, JSON.stringify(result)); assert.equal(result.status, "replacement-publication-ready");
  if (result.status === "replacement-publication-ready") assert.deepEqual(result.grants, r.plan.grants);
  assert.equal(JSON.stringify(r.h.snapshot), before);
  assert.deepEqual(await r.reconciler.reconcileReassignment(operationId, replacement), { ok: false, reason: "missing-exact-replacement-grant" });
});
test("partial publication still returns the entire original batch for idempotent retry", async () => {
  const r = await reassignmentHarness();
  r.h.snapshot = { ...r.h.snapshot, rows: r.h.snapshot.rows.filter(row => row !== r.grants[1]) };
  const result = await r.reconciler.preflightReplacement(operationId, replacement);
  assert.ok(result.ok, JSON.stringify(result)); assert.equal(result.status, "replacement-publication-ready");
  if (result.status === "replacement-publication-ready") assert.deepEqual(result.grants, r.plan.grants);
});
test("preflight verifies stored candidate signatures, not just their structure", async () => {
  const r = await reassignmentHarness(); unpublish(r);
  const corrupted = structuredClone(r.plan);
  const row = JSON.parse(corrupted.grants[0].recordJson); row.sig = "forged";
  r.documents.set(operationId, JSON.stringify({ ...corrupted, grants: [
    { ...corrupted.grants[0], recordJson: JSON.stringify(row) }, corrupted.grants[1],
  ] }));
  assert.deepEqual(await r.reconciler.preflightReplacement(operationId, replacement), { ok: false, reason: "unverified-authority" });
});
for (const missing of ["cancellation", "ownership", "history", "old-access"] as const) {
  test(`preflight cannot replace durable ${missing} evidence with candidate grants`, async () => {
    const r = await reassignmentHarness(); unpublish(r);
    if (missing === "cancellation") r.h.snapshot = { ...r.h.snapshot, rows: r.h.snapshot.rows.filter(row => row !== r.h.records[0]) };
    if (missing === "ownership") r.h.snapshot = { ...r.h.snapshot, rows: r.h.snapshot.rows.filter(row => row.kind !== "object") };
    if (missing === "history") r.h.snapshot = { ...r.h.snapshot, completeThrough: at - 1, history: { ...r.h.snapshot.history, completeThrough: at - 1 } };
    if (missing === "old-access") r.h.snapshot = { ...r.h.snapshot, rows: [...r.h.snapshot.rows, ...group()] };
    assert.equal((await r.reconciler.preflightReplacement(operationId, replacement)).ok, false);
  });
}
test("a newer replacement cancellation blocks replaying the saved grant batch", async () => {
  const r = await reassignmentHarness(); unpublish(r);
  r.h.snapshot = { ...r.h.snapshot, rows: [...r.h.snapshot.rows, grant("post", 0, 5, destination, replacement)] };
  assert.deepEqual(await r.reconciler.preflightReplacement(operationId, replacement), { ok: false, reason: "replacement-access-missing" });
});
for (const window of [{ from: at - 20, until: at }, { from: at + 1, until: at + 100 }]) {
  test(`preflight rejects inactive saved windows: ${JSON.stringify(window)}`, async () => {
    const r = await reassignmentHarness(window); unpublish(r);
    assert.deepEqual(await r.reconciler.preflightReplacement(operationId, replacement), { ok: false, reason: "replacement-access-missing" });
  });
}
test("preflight rechecks plan durability and evaluation time after verification", async () => {
  const r = await reassignmentHarness(); unpublish(r); let reads = 0;
  const missing = createCancellationReconciler({ ...r.input, replacementGrants: { async load(id, target) {
    if (++reads > 1) r.documents.clear(); return r.plans.load(id, target);
  } } });
  assert.deepEqual(await missing.preflightReplacement(operationId, replacement), { ok: false, reason: "replacement-plan-changed" });
  const fresh = await reassignmentHarness(); unpublish(fresh); reads = 0;
  const expired = createCancellationReconciler({ ...fresh.input, clock: () => at + (reads > 1 ? 1 : 0),
    replacementGrants: { async load(id, target) { reads++; return fresh.plans.load(id, target); } } });
  assert.deepEqual(await expired.preflightReplacement(operationId, replacement), { ok: false, reason: "stale-evaluation" });
});

function beforeCancellation(h: Awaited<ReturnType<typeof harness>>, extra: Row[] = []) {
  h.snapshot = { ...h.snapshot, rows: [ownership(), grant("post", 1, 1), grant("see", 1, 1), ...extra] };
}
test("cancellation preflight verifies the saved batch without claiming revocation", async () => {
  const h = await harness(); beforeCancellation(h);
  const before = JSON.stringify(h.snapshot), saved = await h.outbox.load(operationId);
  const result = await h.reconciler.preflightCancellation(operationId);
  assert.ok(result.ok, JSON.stringify(result)); assert.equal(result.status, "cancellation-publication-ready");
  if (result.status === "cancellation-publication-ready") assert.deepEqual(result.cancellations, saved!.cancellations);
  assert.equal(JSON.stringify(h.snapshot), before);
  assert.deepEqual(await h.reconciler.reconcile(operationId), { ok: false, reason: "missing-exact-cancellation" });
});
test("partial cancellation publication retains the entire original retry batch", async () => {
  const h = await harness(); beforeCancellation(h, [h.records[0]]);
  const result = await h.reconciler.preflightCancellation(operationId);
  assert.ok(result.ok, JSON.stringify(result));
  if (result.status === "cancellation-publication-ready") assert.equal(result.cancellations.length, 2);
});
for (const row of [grant("post", 0, 2, destination, pub(3)), grant("post", 0, 2, object("need", "2"))]) {
  test(`cancellation preflight refuses unrelated target ${row.soul}`, async () => {
    const h = await harness([destination], agent, undefined, [row]); beforeCancellation(h);
    assert.deepEqual(await h.reconciler.preflightCancellation(operationId), { ok: false, reason: "cancellation-outside-operation" });
  });
}
test("forged saved cancellation bytes fail signature validation", async () => {
  const original = grant("post"), row = { ...original, record: { ...original.record as object, sig: "forged" } };
  const h = await harness([destination], agent, undefined, [row, grant("see")]); beforeCancellation(h);
  assert.deepEqual(await h.reconciler.preflightCancellation(operationId), { ok: false, reason: "unverified-authority" });
});
for (const extra of [[grant("post", 1, 3)], group()]) test("cancellation preflight refuses surviving independent access", async () => {
  const h = await harness(); beforeCancellation(h, extra);
  assert.deepEqual(await h.reconciler.preflightCancellation(operationId), { ok: false, reason: "access-remains" });
});
function groupCancellation(kind: "membership" | "object-set", prior: string[] = []) {
  const ref = group()[kind === "membership" ? 0 : 2];
  return sign("cancel", { kind, rowSoul: ref.soul, cancelId: "a".repeat(64), prior, signer: owner,
    predicate: "same-group", set, member: agent, setOwner: owner, ...(kind === "object-set" ? { object: destination } : {}) });
}
for (const kind of ["membership", "object-set"] as const) test(`verified ${kind} cancellation can remove group access`, async () => {
  const h = await harness([destination], agent, undefined, [grant("post"), grant("see"), groupCancellation(kind)]);
  beforeCancellation(h, group());
  const result = await h.reconciler.preflightCancellation(operationId);
  assert.ok(result.ok, JSON.stringify(result)); assert.equal(result.status, "cancellation-publication-ready");
});
test("membership cancellation requires a durable relation to a registered destination", async () => {
  const h = await harness([destination], agent, undefined, [grant("post"), grant("see"), groupCancellation("membership")]);
  beforeCancellation(h, group().slice(0, 2));
  assert.deepEqual(await h.reconciler.preflightCancellation(operationId), { ok: false, reason: "cancellation-outside-operation" });
});
test("group cancellation cannot omit its predecessor history", async () => {
  const h = await harness([destination], agent, undefined, [grant("post"), grant("see"), groupCancellation("membership", ["b".repeat(64)])]);
  beforeCancellation(h, group());
  assert.deepEqual(await h.reconciler.preflightCancellation(operationId), { ok: false, reason: "unverified-authority" });
});
test("cancellation preflight requires ownership and current complete history", async () => {
  const h = await harness(); beforeCancellation(h);
  const original = h.snapshot;
  h.snapshot = { ...original, rows: original.rows.filter(row => row.kind !== "object") };
  assert.equal((await h.reconciler.preflightCancellation(operationId)).ok, false);
  h.snapshot = { ...original, completeThrough: at - 1, history: { ...original.history, completeThrough: at - 1 } };
  assert.equal((await h.reconciler.preflightCancellation(operationId)).ok, false);
});
test("cancellation preflight rejects storage loss and an expired evaluation", async () => {
  const h = await harness(); beforeCancellation(h); let reads = 0;
  const input = { inventory: h.inventory, config: h.config, source: async () => h.snapshot, clock: () => at };
  const lost = createCancellationReconciler({ ...input, outbox: { async load(id) {
    if (++reads > 1) return null; return h.outbox.load(id);
  } } });
  assert.deepEqual(await lost.preflightCancellation(operationId), { ok: false, reason: "operation-changed" });
  reads = 0;
  const expired = createCancellationReconciler({ ...input, clock: () => at + (reads > 1 ? 1 : 0), outbox: { async load(id) {
    reads++; return h.outbox.load(id);
  } } });
  assert.deepEqual(await expired.preflightCancellation(operationId), { ok: false, reason: "stale-evaluation" });
});

test("snapshots with owner rotations fail reconciliation until cancellation uses the current key", async () => {
  const h = await harness([destination], agent);
  const rotation = mintOwnerForumRotation({ at: at - 30 });
  h.snapshot = { ...h.snapshot, rows: [sign("object", { owner, object: destination }, 2), ...h.snapshot.rows.slice(1)], history: {
    ...h.snapshot.history,
    accounts: h.snapshot.history.accounts.map(a =>
      a.principal === owner ? { ...a, rotations: [rotation] } : a),
  } };
  const reconciler = createCancellationReconciler({ inventory: h.inventory, outbox: h.outbox,
    config: h.config, clock: () => at, source: async () => h.snapshot });
  assert.equal((await reconciler.reconcile(operationId)).ok, false);
});

for (const witness of ["valid", "missing"] as const) test(`retired signing key cancellation requires ${witness} owner attest evidence`, async () => {
  const b64 = (value: string | Uint8Array) => Buffer.from(value).toString("base64url");
  const rows = await Promise.all((["see", "post"] as const).map(async kind => {
    const row = sign(kind, { owner, object: destination, accessor: agent, stated: 0, hamState: 10,
      from: at - 100, until: at + 100, issuedAt: at - 40 }, 2);
    const parsed = parseForumAuthority(kind, row.record)!;
    const data = b64(JSON.stringify({ alg: "ES384", typ: "JWT" })) + "." + b64(JSON.stringify({
      typ: "sociacl-acl-attest-v1", principal: owner, recordId: await recoveryId(parsed.bytes), iat: at - 40, exp: at + 100,
    }));
    const attest = data + "." + b64(p384.sign(new TextEncoder().encode(data), secret(2), { prehash: true, format: "compact" }));
    return witness === "missing" ? row : { ...row, record: { ...row.record as object, attest } };
  }));
  const h = await harness([destination], agent, undefined, rows);
  h.snapshot = { ...h.snapshot, rows: [sign("object", { owner, object: destination }, 2), ...rows], history: {
    completeThrough: at, links: [], accounts: [owner, agent].map(principal => ({ principal,
      rotations: principal === owner ? [mintOwnerForumRotation({ at: at - 30 })] : [], revocations: [], genesisEpubBindings: [] })),
  } };
  const reconciler = createCancellationReconciler({ inventory: h.inventory, outbox: h.outbox,
    config: h.config, clock: () => at, source: async () => h.snapshot });
  const result = await reconciler.reconcile(operationId);
  assert.ok(result.ok, JSON.stringify(result));
});
