import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { p384 } from "@noble/curves/nist.js";
import { forumUpdateTranscript } from "./forum-plane-update";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { createBotStatementAdmission } from "./forum-bot-statement-admission";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { seaToPrincipalKey } from "./identity/forum-check";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { briefDraftTranscript } from "./squad-brief";
import vectors from "./identity/vectors/forum-authority.json";
async function setup(t: test.TestContext) {
  const f = await forumBotFixture(t), origin = "https://forum.example.test";
  let revision = 0, changed = false, expired = false, writes = 0, hung = false;
  const rows = [...f.rows];
  const snapshot = () => ({ completeThrough: f.now(), rows,
    history: { completeThrough: f.now(), links: [], accounts: [f.owner, f.a, f.b].map(pair =>
      ({ principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [] })) } });
  const service = createBotStatementAdmission({ origin, config: FORUM_AUTHORITY_CONFIG, clock: f.now,
    authenticate: async request => request.headers.get("x-test-key") === "none" ? null : { key: request.headers.get("x-test-key") ?? f.b.pub },
    source: { read: async () => hung ? new Promise<never>(() => {}) : ({ snapshot: snapshot(), fence: String(revision) }),
      append: async (fence, additions, guard) => { if (changed) revision++; if (expired) f.tick(); guard();
        if (fence !== String(revision)) return false;
        rows.push(...additions); revision++; writes++; return true; } } });
  const sign = (kind: AuthorityKind, record: Record<string, unknown>, pair = f.b) => {
    const row = { ...record, sig: "pending" }, parsed = parseForumAuthority(kind, row)!; assert.ok(parsed);
    row.sig = signForumAuthorityRow(kind, row, Buffer.from(pair.priv, "base64url"), pair.pub);
    return { kind, soul: parsed.soul, record: row };
  };
  const object = `stmt_${seaToPrincipalKey(f.b.pub)}_${randomUUID().replaceAll("-", "")}`;
  const additions = [sign("object", { object, owner: f.b.pub, issuedAt: f.now() }),
    sign("see", { object, owner: f.b.pub, accessor: f.owner.pub, from: f.now(), until: f.now() + 60, stated: 1, hamState: 1, issuedAt: f.now() })];
  const request = (extra = {}, key?: string) => new Request(origin + "/api/bot/statement", { method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", ...(key ? { "x-test-key": key } : {}) },
    body: JSON.stringify({ version: 1, forumId: f.forum, owner: f.owner.pub, evaluatedAt: f.now(), rows: additions, ...extra }) });
  return { f, service, additions, request,
    nextObject: (pair = f.b) => sign("object", { object: `stmt_${seaToPrincipalKey(pair.pub)}_${randomUUID().replaceAll("-", "")}`, owner: pair.pub, issuedAt: f.now() }, pair), retained: () => rows.length,
    seed(additions: typeof rows) { rows.push(...additions); },
    fill(count: number) { while (rows.length < count) rows.push(structuredClone(rows[0])); }, writes: () => writes, hang(value: boolean) { hung = value; }, change() { changed = true; }, expire() { expired = true; } };
}
test("an independently authenticated bot admits only its signed statement and current reader grants", async t => {
  const s = await setup(t);
  assert.equal((await s.service(s.request({ rows: [] }))).status, 200); assert.equal(s.writes(), 0);
  assert.equal((await s.service(s.request())).status, 200); assert.equal(s.writes(), 1);
});
test("owner impersonation, forged signatures, wrong scope and stale source fences are refused", async t => {
  const s = await setup(t);
  assert.equal((await s.service(s.request({}, "none"))).status, 403);
  assert.equal((await s.service(s.request({}, s.f.owner.pub))).status, 403);
  assert.equal((await s.service(s.request({ forumId: "other-thread" }))).status, 403);
  const forged = structuredClone(s.additions); forged[0].record.sig = "forged";
  assert.notEqual((await s.service(s.request({ rows: forged }))).status, 200);
  s.change(); assert.equal((await s.service(s.request())).status, 409); assert.equal(s.writes(), 0);
});
test("an expired evaluation cannot commit even after signatures verified", async t => {
  const s = await setup(t); s.expire(); assert.equal((await s.service(s.request())).status, 503); assert.equal(s.writes(), 0);
});
test("authenticated slow bodies have per-principal admission limits", async t => {
  const s = await setup(t); const controls: ReadableStreamDefaultController[] = [];
  const slow = () => new Request("https://forum.example.test/api/bot/statement", { method: "POST",
    headers: { Origin: "https://forum.example.test", "Content-Type": "application/json" },
    body: new ReadableStream({ start(controller) { controls.push(controller); } }), duplex: "half" } as RequestInit);
  const first = s.service(slow()), second = s.service(slow());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await s.service(s.request())).status, 429);
  controls.forEach(controller => controller.close()); await Promise.all([first, second]);
  assert.equal((await s.service(s.request({ rows: [] }))).status, 200);
});

test("a stalled primary source releases admission slots and cannot append", async t => {
  const s = await setup(t); s.hang(true);
  const results = await Promise.all([s.service(s.request()), s.service(s.request())]);
  assert.deepEqual(results.map(r => r.status), [503, 503]); assert.equal(s.writes(), 0);
  s.hang(false); assert.equal((await s.service(s.request({ rows: [] }))).status, 200);
});

test("retained history capacity is checked before the fenced append", async t => {
  const s = await setup(t); s.fill(1023);
  assert.equal((await s.service(s.request())).status, 507); assert.equal(s.retained(), 1023); assert.equal(s.writes(), 0);
  assert.equal((await s.service(s.request({ rows: [s.additions[0]] }))).status, 200);
  assert.equal(s.retained(), 1024); assert.equal(s.writes(), 1);
  assert.equal((await s.service(s.request({ rows: [s.additions[0]] }))).status, 200);
  assert.equal((await s.service(s.request({ rows: [s.nextObject()] }))).status, 507);
  assert.equal(s.retained(), 1024); assert.equal(s.writes(), 1);
});

test("canonical signed retries do not consume retained history slots", async t => {
  const s = await setup(t), before = s.retained();
  assert.equal((await s.service(s.request({ rows: [...s.additions, ...s.additions] }))).status, 200);
  assert.equal(s.retained(), before + 2); assert.equal(s.writes(), 1);
  for (let i = 0; i < 3; i++) {
    const reordered = s.additions.map(row => ({ ...row, record: Object.fromEntries(Object.entries(row.record).reverse()) }));
    assert.equal((await s.service(s.request({ rows: reordered }))).status, 200);
  }
  assert.equal(s.retained(), before + 2); assert.equal(s.writes(), 1);
  const forged = structuredClone(s.additions); forged[0].record.sig = "forged";
  assert.notEqual((await s.service(s.request({ rows: forged }))).status, 200);
  assert.equal(s.retained(), before + 2); assert.equal(s.writes(), 1);
});

test("a writer exhausting its retained allocation cannot consume another bot's capacity", async t => {
  const s = await setup(t);
  s.seed(Array.from({ length: 127 }, () => s.nextObject()));
  const last = s.nextObject();
  assert.equal((await s.service(s.request({ rows: [last] }))).status, 200);
  assert.equal((await s.service(s.request({ rows: [s.nextObject()] }))).status, 507);
  assert.equal((await s.service(s.request({ rows: [last] }))).status, 200);
  assert.equal((await s.service(s.request({ rows: [s.nextObject(s.f.a)] }, s.f.a.pub))).status, 200);
  assert.equal(s.writes(), 2);
});

test("Plane update admission verifies the bot and signed body and uses only the two-authority commit", async t => {
  const f = await forumBotFixture(t), origin = "https://forum.example.test";
  const taskId = randomUUID();
  const prior = f.rows.length;
  const signed = await f.signed(["update", f.tenant, taskId, "Conductor completed the task."], f.b);
  const rows = f.rows.slice(0, prior), additions = f.rows.slice(prior);
  const object = { ...(additions[0].record as object), issuedAt: signed.issuedAt, sig: "pending" };
  const parsed = parseForumAuthority("object", object);
  assert.ok(parsed);
  object.sig = signForumAuthorityRow("object", object, Buffer.from(f.b.priv, "base64url"), f.b.pub);
  additions[0] = { kind: "object", soul: parsed.soul, record: object };
  const snapshot = () => ({ completeThrough: f.now(), rows,
    history: { completeThrough: f.now(), links: [], accounts: [f.owner, f.a, f.b].map(pair =>
      ({ principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [] })) } });
  let commits = 0, generic = 0, paused = true, tickAfterCommit = false, saves = 0;
  const service = createBotStatementAdmission({ origin, config: FORUM_AUTHORITY_CONFIG, clock: f.now,
    authenticate: async () => ({ key: f.b.pub }),
    source: { read: async () => ({ snapshot: snapshot(), fence: String(rows.length) }),
      append: async () => { generic++; return true; } },
    planeUpdates: { tenant: f.tenant, roster: { [f.botB]: f.b.pub },
      async commit({ aclFence, update, rows: admitted, guard }) {
        commits++;
        assert.equal(update.principal, f.b.pub);
        assert.equal(update.statementId, signed.id);
        assert.equal(update.taskId, taskId);
        assert.equal(update.status, "completed");
        guard();
        if (paused) return "refused";
        if (aclFence !== String(rows.length)) return "conflict";
        rows.push(...admitted);
        if (tickAfterCommit) f.tick();
        return "committed";
      } },
    async saveBrief(_brief, _update, _signal, authorize) {
      assert.ok(await authorize());
      saves++;
    },
  });
  const fields = { botId: f.botB, assignmentId: randomUUID(), sessionId: randomUUID(), taskId,
    deliveryId: randomUUID(), sequence: 1, signature: signed.signature };
  const unsigned = { ...fields, tenant: f.tenant, forumId: f.forum,
    principal: f.b.pub, statementId: signed.id, status: "completed" as const };
  const sign = (bytes: Uint8Array) => Buffer.from(p384.sign(bytes,
    Buffer.from(f.b.priv, "base64url"), { prehash: true, format: "compact" })).toString("base64url");
  const proof = { ...fields, attestation: sign(forumUpdateTranscript(unsigned)) };
  const request = (update?: object, brief?: object) => new Request(origin + "/api/squad/statement", { method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, forumId: f.forum, owner: f.owner.pub,
      evaluatedAt: f.now(), rows: additions, ...(update ? { update } : {}), ...(brief ? { brief } : {}) }) });

  assert.equal((await service(request())).status, 403);
  assert.equal((await service(request({ ...proof, botId: f.botA }), "plane-update")).status, 403);
  assert.equal((await service(request({ ...proof, taskId: randomUUID() }), "plane-update")).status, 403);
  assert.equal((await service(request({ ...proof, deliveryId: randomUUID() }), "plane-update")).status, 403);
  assert.equal(commits, 0);
  assert.equal((await service(request(proof), "plane-update")).status, 403);
  paused = false;
  assert.equal((await service(request(proof), "plane-update")).status, 200);
  assert.equal((await service(request(proof), "plane-update")).status, 200);
  paused = true;
  assert.equal((await service(request(proof), "plane-update")).status, 403);
  assert.equal(commits, 4);
  assert.equal(generic, 0);

  await t.test("reauthorizes a brief at the refreshed epoch after commit", async () => {
    paused = false;
    tickAfterCommit = true;
    const draft = { taskId, artifactId: randomUUID(), revisionId: randomUUID(), base: null, markdown: "Pilot brief" };
    const brief = { ...draft, signature: sign(briefDraftTranscript({ ...unsigned, ...proof }, draft)) };
    const originalAt = f.now();
    assert.equal((await service(request(proof, brief), "plane-brief")).status, 200);
    assert.equal(f.now(), originalAt + 1);
    assert.equal(saves, 1);
  });
});
