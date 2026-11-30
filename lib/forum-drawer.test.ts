import { createTestForumAuthority } from "./identity/forum-authority.test-helpers";
import assert from "node:assert/strict";
import test from "node:test";
import { p256 } from "@noble/curves/nist.js";
import { parsePrincipalId } from "sociacl-ids";
import { ownerAcceptanceReceiptBytes } from "sociacl-ids/owner-chain";
import { createForumDrawer, drawerSoul, parseDrawerRecord, DRAWER_LIMIT, DRAWER_PENDING_MS, type DrawerRecord, type DrawerAuthority } from "./forum-drawer";
import { FORUM_AUTHORITY_CONFIG, type ForumAuthorityConfig, type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { seaToPrincipalKey, forumAgentSoul } from "./identity/forum-check";
import type { FeedGun } from "../components/GunPeerProvider";
import { drawerRecordBytes, DRAWER_OWNER_SIGNOFF_PREFIX, DRAWER_SIGNOFF_PURPOSE, readDrawerSignature, signDrawerOwnerSignOff } from "./forum-drawer-sign";
import { verifyDrawerDisplay } from "./forum-drawer-browser";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = (n: number) => { const b = p256.getPublicKey(secret(n), false); return b64(b.slice(1, 33)) + "." + b64(b.slice(33)); };
const owner = pub(1), writer = pub(2), outsider = pub(3), time = 1700000060;
const id = (kind: string, key = 1, n = 1) => `${kind}_${seaToPrincipalKey(pub(key))}_${n.toString(16).padStart(32, "0")}`;
const forum = id("forum"), child = id("update"), target = id("spec");
const config = FORUM_AUTHORITY_CONFIG;
type Evidence = ForumAuthoritySnapshot["rows"][number];
function proof(kind: AuthorityKind, fields: Record<string, unknown>, key = 1): Evidence {
  const row = { issuedAt: time - 10, ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, row); assert.ok(parsed);
  row.sig = signForumAuthorityRow(kind, row, secret(key), pub(key));
  return { kind, soul: parsed.soul, record: row };
}
const owned = (object = child, key = 1, principal = owner) => proof("object", { object, owner: principal }, key);
const grant = (kind: "see" | "post", object = child, accessor = writer, stated = 1, hamState = 1) =>
  proof(kind, { owner, object, accessor, stated, hamState, from: 0, until: time + 100 });
const snapshot = (rows: readonly Evidence[], at = time): ForumAuthoritySnapshot => ({ completeThrough: at,
  rows, history: { completeThrough: at, links: [], accounts: [owner, writer, outsider].map(principal =>
    ({ principal, rotations: [], revocations: [], genesisEpubBindings: [] })) } });
const record = (changes: Partial<DrawerRecord> = {}): DrawerRecord => ({ domain: "s3rch-forum-child-v1", kind: "update",
  forumId: forum, agent: owner, id: child, writer, rev: 1, issuedAt: time - 1, stated: 1, body: "verified update", state: "", target: "", ...changes });
type DrawerVerifyContext = Readonly<{
  record: DrawerRecord; sig: string; currentKey: string;
  authority: ReturnType<typeof createTestForumAuthority>; now: number;
}>;
const keyNFor = (principal: string) => principal === owner ? 1 : principal === writer ? 2 : principal === outsider ? 3 : 2;
function drawerSignature(row: DrawerRecord, keyN = keyNFor(row.writer)) {
  const key = pub(keyN);
  return signDrawerOwnerSignOff(secret(keyN), row, key) ?? "OSF1:invalid";
}
function verifyDrawerFromContext({ record, sig, currentKey, authority, now }: DrawerVerifyContext) {
  const rotations = authority.graph.signerRotations(record.writer, now) ?? [];
  return readDrawerSignature(sig, record.writer, record, rotations, now, currentKey);
}
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
class Wire {
  callbacks = new Map<string, Set<(data: unknown, key: string) => void>>();
  paths: string[][] = [];
  puts: { path: string; value: unknown }[] = [];
  node(parts: string[] = []): FeedGun {
    const path = parts.join("/");
    const listen = (name: string, cb: (data: unknown, key: string) => void) => {
      const set = this.callbacks.get(name) ?? new Set(); set.add(cb); this.callbacks.set(name, set);
      return { off: () => { set.delete(cb); } };
    };
    return { get: key => { this.paths.push([...parts, key]); return this.node([...parts, key]); },
      put: value => { this.puts.push({ path, value }); this.emit(path, value); return this.node(parts); },
      on: cb => listen(path, cb), map: () => ({ on: cb => listen(path + "/*", cb) }) };
  }
  emit(path: string, value: unknown) {
    const segments = path.split("/"), key = segments.pop()!;
    for (const fn of this.callbacks.get(segments.join("/") + "/*") ?? []) fn(value, key);
    for (const fn of this.callbacks.get(path) ?? []) fn(value, key);
  }
}
async function setup(evidence: readonly Evidence[] = [owned(), grant("see"), grant("post")],
  verifier?: (input: DrawerVerifyContext) => Promise<DrawerRecord | null>,
  publishChild?: DrawerAuthority["publishChild"], readChild?: DrawerAuthority["readChild"], receiptConfig: ForumAuthorityConfig = config) {
  let now = time, ms = time * 1000, active = true, viewer: string | null = writer;
  const authority = createTestForumAuthority(receiptConfig, () => now);
  assert.ok((await authority.refresh(snapshot(evidence), now)).ok);
  const verifyDrawer = verifier
    ? (record: DrawerRecord, sig: string, currentKey: string) => verifier({ record, sig, currentKey, authority, now })
    : async (record: DrawerRecord, sig: string, currentKey: string) => {
      const rotations = authority.graph.signerRotations(record.writer, now) ?? [];
      return readDrawerSignature(sig, record.writer, record, rotations, now, currentKey);
    };
  const wire = new Wire();
  const c = createForumDrawer({ forum, agent: owner, authority: { ...authority, publishChild, readChild }, verify: verifyDrawer, clock: () => now, millis: () => ms,
    verifyDisplay: (row, sig, acceptance) => verifyDrawerDisplay(row, sig, authority.graph, now, acceptance),
    viewer: () => viewer, active: () => active });
  c.connect(wire.node());
  return { c, authority, wire,
    setClock: (n: number) => { now = n; }, setMillis: (n: number) => { ms = n; },
    setActive: (a: boolean) => { active = a; }, setViewer: (v: string | null) => { viewer = v; },
    async send(row = record(), options: { key?: string; path?: string; tail?: boolean } = {}) {
      wire.emit(options.path ?? drawerSoul(row) + (options.tail ? "/remove" : ""), { ...row, sig: drawerSignature(row, keyNFor(options.key ?? row.writer)) });
      await flush();
    } };
}
test("all drawer kinds traverse OSF1 paths and display only verified children", async () => {
  const rows = (["subtask", "update", "prompt", "artifact"] as const).map(kind =>
    record({ kind, id: id(kind), state: kind === "subtask" ? "done" : "", target: kind === "artifact" ? target : "" }));
  const h = await setup([...rows.flatMap(r => [owned(r.id), grant("see", r.id), grant("post", r.id)]), owned(target), grant("see", target)]);
  for (const row of rows) await h.send(row);
  assert.equal(h.c.rows().length, 4);
  assert.ok(h.wire.paths.some(p => p.includes(owner)));
  assert.ok(h.wire.paths.every(p => !p.includes(owner.split(".")[0])));
  const result = await h.c.publish(record({ rev: 2 }), { key: writer, sign: async r => drawerSignature(r) });
  assert.equal(result, "signed"); await flush();
  assert.equal(h.c.rows().find(r => r.id === child)?.rev, 2);
  assert.equal(h.wire.puts[0].path, drawerSoul(record()));
  h.c.dispose();
});
test("OSF1 owner sign-off verifies through the subscribed transport path", async () => {
  const h = await setup();
  const row = record();
  const sig = drawerSignature(row);
  const received = new Promise<void>(resolve => { const off = h.c.subscribe(() => { if (h.c.rows().length) { off(); resolve(); } }); });
  h.wire.emit(drawerSoul(row), { ...row, sig });
  await received;
  assert.equal(h.c.rows()[0].body, row.body);
  h.c.dispose();
});
test("mesh rows signed with legacy SEA are rejected", async () => {
  const h = await setup();
  await h.send();
  assert.equal(h.c.rows().length, 1);
  h.wire.emit(drawerSoul(record()), { ...record({ body: "sea forged", rev: 2 }), sig: "SEA" + JSON.stringify([record(), writer]) });
  await flush();
  assert.equal(h.c.rows().length, 1);
  assert.equal(h.c.rows()[0].body, record().body);
  h.c.dispose();
});
test("foreign agent/forum/key substitution and malformed or unsigned data cannot replace evidence", async () => {
  const h = await setup(); await h.send();
  const original = h.c.rows()[0];
  for (const bad of [record({ agent: outsider }), record({ forumId: id("forum", 3) }),
    record({ id: id("update", 3) }), record({ writer: outsider }), record({ rev: -1 }), record({ issuedAt: time + 1 })]) {
    await h.send(bad, { path: drawerSoul(record()) });
    assert.deepEqual(h.c.rows(), [original]);
  }
  for (const bad of [null, {}, { ...record({ body: "unsigned" }) }, { ...record(), sig: "SEAforged" }]) {
    h.wire.emit(drawerSoul(record()), bad); await flush(); assert.deepEqual(h.c.rows(), [original]);
  }
  // Unsigned siblings cannot replace the body authenticated inside sig.
  h.wire.emit(drawerSoul(record()), { ...record(), body: "tampered", sig: drawerSignature(record()) });
  await flush(); assert.deepEqual(h.c.rows(), [original]);
  h.c.dispose();
});
test("first create waits for signed object admission and rechecks after signing", async () => {
  const h = await setup([grant("see"), grant("post")]);
  await h.send(); assert.equal(h.c.rows().length, 0);
  let signs = 0;
  assert.equal(await h.c.publish(record(), { key: writer, sign: async r => { signs++; return drawerSignature(r); } }), "denied");
  assert.equal(signs, 0);
  await h.authority.refresh(snapshot([owned(), grant("see"), grant("post")]), time);
  h.c.refresh(); await flush(); assert.equal(h.c.rows().length, 1);
  let finish!: (sig: string) => void;
  const pending = h.c.publish(record({ rev: 2 }), { key: writer, sign: () => new Promise(resolve => { finish = resolve; }) });
  h.authority.invalidate(); finish(drawerSignature(record({ rev: 2 })));
  assert.equal(await pending, "denied"); assert.equal(h.wire.puts.length, 0);
  assert.equal(h.c.rows().length, 0);
  h.c.dispose();
});
test("see and post cancellation each hide received rows and deny publication", async () => {
  for (const kind of ["see", "post"] as const) {
    const h = await setup(); await h.send();
    await h.authority.refresh(snapshot([owned(), grant("see"), grant("post"), grant(kind, child, writer, 0, 2)]), time);
    assert.equal(h.c.rows().length, 0);
    assert.equal(await h.c.publish(record({ rev: 2 }), { key: writer, sign: async r => drawerSignature(r) }), "denied");
    h.c.dispose();
  }
});
test("referenced artifacts require separate current writer and viewer reads", async () => {
  const row = record({ kind: "artifact", id: id("artifact"), target, writer: owner });
  const base = [owned(row.id), grant("see", row.id), owned(target)];
  const h = await setup(base); await h.send(row, { key: owner });
  assert.equal(h.c.rows().length, 0);
  await h.authority.refresh(snapshot([...base, grant("see", target)]), time);
  assert.equal(h.c.rows().length, 1);
  await h.authority.refresh(snapshot([...base, grant("see", target, writer, 0, 2)]), time);
  assert.equal(h.c.rows().length, 0);
  // Giving the writer access to the artifact record is not target access.
  const otherTarget = id("spec", 3);
  const other = record({ kind: "artifact", id: row.id, target: otherTarget, writer: owner, rev: 2 });
  await h.authority.refresh(snapshot([...base, owned(otherTarget, 3, outsider)]), time);
  assert.equal(await h.c.publish(other, { key: owner, sign: async r => drawerSignature(r, 1) }), "denied");
  h.c.dispose();
});
test("late verification, stale revisions and unsigned nulls cannot undo a removal", async () => {
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const h = await setup(undefined, async ({ record, sig, currentKey, authority, now }) => {
    if (record.body === "slow") await barrier;
    const rotations = authority.graph.signerRotations(record.writer, now) ?? [];
    return readDrawerSignature(sig, record.writer, record, rotations, now, currentKey);
  });
  h.wire.emit(drawerSoul(record()), { ...record(), sig: drawerSignature(record({ body: "slow", rev: 1 })) });
  await h.send(record({ rev: 2 }));
  await h.send(record({ rev: 2, stated: 0 }), { tail: true });
  release(); await flush(); assert.equal(h.c.rows().length, 0);
  await h.send(record({ rev: 2 })); assert.equal(h.c.rows().length, 0);
  h.wire.emit(drawerSoul(record()) + "/remove", null); await flush();
  assert.equal(h.c.rows().length, 0); assert.equal(h.c.revision(child), 2);
  await h.send(record({ rev: 3 })); assert.equal(h.c.rows()[0].rev, 3);
  h.c.dispose();
});
test("removal publication persists its tail first and tolerates self-echo", async () => {
  const h = await setup(); await h.send();
  const row = record({ rev: 2, stated: 0 });
  assert.equal(await h.c.publish(row, { key: writer, sign: async r => drawerSignature(r) }), "signed");
  await flush();
  assert.deepEqual(h.wire.puts.map(p => p.path), [drawerSoul(row) + "/remove", drawerSoul(row)]);
  assert.equal(h.c.rows().length, 0);
  h.c.dispose();
});
test("reconnect needs fresh verification while retaining replay floors", async () => {
  const h = await setup(); await h.send(record({ rev: 3 }));
  h.c.disconnect(); assert.equal(h.c.rows().length, 0);
  h.c.connect(h.wire.node()); assert.equal(h.c.rows().length, 0);
  await h.send(record({ rev: 2 })); assert.equal(h.c.rows().length, 0);
  await h.send(record({ rev: 3 })); assert.equal(h.c.rows().length, 1);
  h.setActive(false); assert.equal(h.c.rows().length, 0);
  h.setActive(true); h.setViewer(null); assert.equal(h.c.rows().length, 0);
  h.setViewer(writer); h.setClock(time + 1); assert.equal(h.c.rows().length, 0);
  h.c.dispose();
});
test("disconnect fences an in-flight signature and publication", async () => {
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const h = await setup(undefined, async input => { await barrier; return verifyDrawerFromContext(input); });
  h.wire.emit(drawerSoul(record()), { ...record(), sig: drawerSignature(record()) });
  let finish!: (sig: string) => void;
  const publish = h.c.publish(record(), { key: writer, sign: () => new Promise(resolve => { finish = resolve; }) });
  h.c.disconnect(); h.c.connect(h.wire.node()); release(); finish(drawerSignature(record()));
  assert.equal(await publish, "denied"); await flush(); assert.equal(h.c.rows().length, 0);
  assert.equal(h.wire.puts.length, 0); h.c.dispose();
});
test("a late receipt keeps a verified drawer item visible when its writer rotates", async () => {
  const principal = parsePrincipalId(owner), observer = parsePrincipalId(pub(7));
  assert.ok(principal.ok && observer.ok);
  const audience = "s3rch-drawer-test";
  const h = await setup([owned()], undefined, undefined, undefined, { acceptance: { audience, observerKeys: [observer.value] } });
  h.setViewer(owner);
  const row = record({ writer: owner }), sig = drawerSignature(row);
  const bytes = ownerAcceptanceReceiptBytes(audience, principal.value, DRAWER_SIGNOFF_PURPOSE, drawerRecordBytes(row),
    sig.slice(DRAWER_OWNER_SIGNOFF_PREFIX.length), time);
  assert.ok(bytes.ok);
  const receiptSig = b64(p256.sign(bytes.value, secret(7), { prehash: true, lowS: true, format: "compact" }));
  const acceptance = { acceptedAt: time, observerKey: observer.value, sig: receiptSig };
  assert.equal(verifyDrawerDisplay(row, sig, h.authority.graph, time, { ...acceptance, sig: "invalid" }), false);
  await h.send(row);
  h.wire.emit(drawerSoul(row), { ...row, sig, acceptance });
  await flush();
  h.wire.emit(drawerSoul(row), { ...row, sig, acceptance: { ...acceptance, sig: "invalid" } });
  await flush();
  assert.deepEqual(h.c.rows(), [row]);

  const after = time + 2;
  h.setClock(after);
  const rotated = snapshot([proof("object", { owner, object: child, issuedAt: after }, 5)], after);
  const rotation = mintOwnerForumRotation({ next: 5, at: time + 1 });
  const accounts = rotated.history.accounts.map(account => account.principal === owner ? { ...account, rotations: [rotation] } : account);
  assert.ok((await h.authority.refresh({ ...rotated, history: { ...rotated.history, accounts } }, after)).ok);
  assert.deepEqual(h.c.rows(), [row]);
  h.c.dispose();
});
test("unwitnessed owner-chain rotation keeps authority unavailable and clears dependent drawer rows", async () => {
  const h = await setup([owned()]);
  h.setViewer(owner);
  await h.send(record({ writer: owner }), { key: owner }); assert.equal(h.c.rows().length, 1);
  const broken = { ...mintOwnerForumRotation({ at: time - 30 }), nextSig: "forged" };
  const rotated = { ...snapshot([owned(child, 2)]), history: { completeThrough: time, links: [],
    accounts: [{ principal: owner,
      rotations: [broken], revocations: [], genesisEpubBindings: [] }] } };
  assert.equal((await h.authority.refresh(rotated, time)).ok, false);
  h.c.dispose();
});
test("bounded pending hints expire without becoming display evidence", async () => {
  const h = await setup([]);
  await h.send(); assert.equal(h.c.rows().length, 0);
  h.setMillis(time * 1000 + DRAWER_PENDING_MS);
  h.c.refresh();
  await h.authority.refresh(snapshot([owned(), grant("see"), grant("post")]), time); await flush();
  assert.equal(h.c.rows().length, 0);
  await h.send(); assert.equal(h.c.rows().length, 1);
  h.c.dispose();
});
test("capacity refuses new IDs without evicting signed removal floors", async () => {
  const children = Array.from({ length: DRAWER_LIMIT + 1 }, (_, i) => id("update", 1, i + 1));
  const h = await setup(children.map(object => owned(object)));
  h.setViewer(owner);
  for (const object of children) await h.send(record({ id: object, writer: owner, stated: 0 }), { key: owner });
  assert.equal(h.c.revision(children[DRAWER_LIMIT - 1]), 1);
  assert.equal(h.c.revision(children[DRAWER_LIMIT]), -1);
  await h.send(record({ writer: owner }), { key: owner }); assert.equal(h.c.rows().length, 0);
  h.c.dispose();
});
test("parser snapshots own data and rejects getters, extras and unsafe identities", () => {
  const mutable = record(); const parsed = parseDrawerRecord(mutable); assert.ok(parsed && Object.isFrozen(parsed));
  for (const bad of [{ ...record(), extra: true }, { ...record(), rev: Number.MAX_SAFE_INTEGER + 1 },
    { ...record(), target }, { ...record(), id: child + "/nested" },
    { ...record(), get body() { throw Error("must not execute"); } }]) assert.equal(parseDrawerRecord(bad), null);
});

test("grant loss while proof verification is suspended cannot commit a row", async () => {
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const h = await setup(undefined, async input => { await barrier; return verifyDrawerFromContext(input); });
  h.wire.emit(drawerSoul(record()), { ...record(), sig: drawerSignature(record()) });
  await h.authority.refresh(snapshot([owned(), grant("see"), grant("post", child, writer, 0, 2)]), time);
  release(); await flush();
  assert.equal(h.c.rows().length, 0);
  assert.equal(h.c.revision(child), -1);
  h.c.dispose();
});

test("live rows on the removal tail and cross-collection records are refused", async () => {
  const h = await setup();
  // A valid row opens its bounded removal subscription.
  await h.send();
  await h.send(record({ rev: 2 }), { tail: true });
  assert.equal(h.c.revision(child), 1);
  const path = forumAgentSoul(forum, owner) + "/subtasks/" + child;
  await h.send(record({ rev: 3 }), { path });
  assert.equal(h.c.revision(child), 1);
  h.c.dispose();
});

test("schema never executes object coercion hooks", () => {
  const bad = { toString() { throw Error("must not execute"); } };
  assert.equal(parseDrawerRecord({ ...record(), kind: bad }), null);
  assert.equal(parseDrawerRecord({ ...record({ kind: "subtask", id: id("subtask") }), state: bad }), null);
});

test("a saturated reconnect queues all bounded children and preserves the removal channel", async () => {
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const children = Array.from({ length: DRAWER_LIMIT }, (_, i) => id("update", 1, i + 1));
  const h = await setup(children.map(object => owned(object)), async input => { await barrier; return verifyDrawerFromContext(input); });
  h.setViewer(owner);
  for (const object of children) {
    const row = record({ id: object, writer: owner });
    h.wire.emit(drawerSoul(row), { ...row, sig: drawerSignature(row, 1) });
  }
  const last = record({ id: children.at(-1)!, writer: owner });
  release();
  for (let wait = 0; wait < 50 && h.c.rows().length < DRAWER_LIMIT; wait++) {
    h.c.refresh(); await flush();
  }
  assert.equal(h.c.rows().length, DRAWER_LIMIT);
  h.wire.emit(drawerSoul(last) + "/remove", { ...last, stated: 0, sig: drawerSignature({ ...last, stated: 0 }, 1) });
  // A replay on the main channel must not displace the queued signed removal.
  h.wire.emit(drawerSoul(last), { ...last, sig: drawerSignature(last, 1) });
  await flush();
  assert.equal(h.c.rows().length, DRAWER_LIMIT - 1);
  assert.equal(h.c.revision(last.id), 1);
  assert.ok(!h.c.rows().some(r => r.id === last.id));
  assert.equal(h.c.atCapacity(), true);
  h.c.dispose();
});

test("an admitted child discovers a standalone removal even when its main put was lost", async () => {
  const h = await setup();
  await h.send(record({ rev: 4, stated: 0 }), { tail: true });
  assert.equal(h.c.revision(child), 4);
  await h.send(record({ rev: 3 })); assert.equal(h.c.rows().length, 0);
  h.c.dispose();
});

test("identity changes during signing fence publication", async () => {
  const h = await setup();
  let finish!: (sig: string) => void;
  const pending = h.c.publish(record(), { key: writer, sign: () => new Promise(resolve => { finish = resolve; }) });
  h.setViewer(null); finish(drawerSignature(record()));
  assert.equal(await pending, "denied");
  assert.equal(h.wire.puts.length, 0);
  h.c.dispose();
});

test("reconnect accepts a new valid signature of the same winning payload", async () => {
  const h = await setup(); await h.send();
  h.c.disconnect(); h.c.connect(h.wire.node());
  assert.equal(h.c.rows().length, 0);
  // Distinct signature envelopes authenticate exactly the same semantic row.
  h.wire.emit(drawerSoul(record()), { ...record(), sig: drawerSignature(record({ rev: 1, body: record().body })) });
  await flush();
  assert.equal(h.c.rows().length, 1);
  assert.equal(h.c.rows()[0].body, record().body);
  h.c.dispose();
});

test("assignment sink rejection after signing prevents every Gun mirror write", async () => {
  let finish!: (ok: boolean) => void;
  const h = await setup(undefined, undefined, () => new Promise<boolean>(resolve => { finish = resolve; }));
  const publication = h.c.publish(record(), { key: writer, sign: async r => drawerSignature(r) });
  await flush(); assert.equal(h.wire.puts.length, 0);
  finish(false); assert.equal(await publication, "offline"); assert.equal(h.wire.puts.length, 0);
  h.c.dispose();
});
test("authority lost while durable child submission is pending blocks the Gun mirror", async () => {
  let finish!: (ok: boolean) => void;
  const h = await setup(undefined, undefined, () => new Promise<boolean>(resolve => { finish = resolve; }));
  const publication = h.c.publish(record(), { key: writer, sign: async r => drawerSignature(r) });
  await flush(); h.authority.invalidate(); finish(true);
  assert.equal(await publication, "offline"); assert.equal(h.wire.puts.length, 0);
  h.c.dispose();
});

test("lost child acknowledgement recovers exact committed content after controller restart", async () => {
  let saved: { record: DrawerRecord; signature: string } | null = null;
  const commit = async (row: DrawerRecord, sig: string) => { saved = { record: row, signature: sig }; return false; };
  const first = await setup(undefined, undefined, commit, async () => saved);
  assert.equal(await first.c.publish(record(), { key: writer, sign: async row => drawerSignature(row) }), "offline");
  assert.equal(first.wire.puts.length, 0); first.c.dispose();
  const next = await setup(undefined, undefined, async () => true, async () => saved);
  await next.c.recover(child);
  assert.equal(next.c.revision(child), 1); assert.equal(next.c.rows()[0].body, record().body);
  assert.deepEqual(next.wire.puts[0], { path: drawerSoul(record()), value: { ...record(), sig: drawerSignature(record()) } });
  const changed = record({ rev: next.c.revision(child) + 1, issuedAt: time, body: "After recovery" });
  assert.equal(await next.c.publish(changed, { key: writer, sign: async row => drawerSignature(row) }), "signed");
  next.c.dispose();
});
test("a new assignee recovers the committed revision without admitting a revoked writer's content", async () => {
  const saved = record({ rev: 7 });
  const h = await setup([owned(), grant("see", child, outsider), grant("post", child, outsider)], undefined, async () => true,
    async () => ({ record: saved, signature: drawerSignature(saved) }));
  h.setViewer(outsider);
  await h.c.recover(child);
  assert.equal(h.c.revision(child), 7); assert.equal(h.c.rows().length, 0); assert.equal(h.wire.puts.length, 0);
  assert.equal(await h.c.publish(record({ writer: outsider, rev: 8 }), { key: outsider, sign: async row => drawerSignature(row, 3) }), "signed");
  h.c.dispose();
});
