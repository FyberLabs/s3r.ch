import { planForumAuthorityRotationResign } from "./forum-authority-rotation-resign";
import { witnessFixture } from "./fixtures/witness";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { offerForumHelp, acceptForumOffer, declineForumOffer, continueForumOfferCancellation } from "./forum-transitions";
import assert from "node:assert/strict";
import test from "node:test";
import { ownerAcceptanceReceiptBytes } from "sociacl-ids/owner-chain";
import { parsePrincipalId } from "sociacl-ids";
import { p384 } from "@noble/curves/nist.js";
import {
  FORUM_AUTHORITY_CONFIG,
  FORUM_AUTHORITY_MAX_EVAL_AGE_SEC,
  type ForumAuthoritySnapshot,
} from "./forum-authority";
import { mintOwnerForumRotation, ownerRotateChainTip } from "./forum-rotation-test-helpers";
import { parseForumAuthority, type AuthorityKind, forumAuthorityRowPurpose } from "./forum-authority-records";
import { ownerSignRow } from "./forum-owner-chain";
import { seaToPrincipalKey, type ForumNeed } from "./forum-check";
import { checkSee, checkForumSee } from "./check";
import { publishForumAuthorized } from "../forum-authorized-publish";
import { createMemorySeeAcl } from "./see-acl";
import { readFileSync } from "node:fs";
import { canForward } from "../forum-report-forward";
import { buildForumStatement } from "../forum-squad";
import vectors from "./vectors/forum-authority.json";
import type { ForumWitnessKey } from "./forum-witness-verification";
const b64 = (x: Uint8Array | string) => Buffer.from(x).toString("base64url");
const secret = (n: number) => { const b = new Uint8Array(48); b[47] = n; return b; };
const pub = (n: number) => { const b = p384.getPublicKey(secret(n), false); return b64(b.slice(1, 49)) + "." + b64(b.slice(49)); };
const owner = pub(1), helper = pub(2), outsider = pub(3);
const id = (kind: string, n = 1, tail = "1") => `${kind}_${seaToPrincipalKey(pub(n))}_${tail.repeat(32)}`;
const object = id("need"), forum = id("forum"), setId = id("set");
const config = FORUM_AUTHORITY_CONFIG;
const time = 1700000060;
const sign = (kind: AuthorityKind, row: Record<string, unknown>, key = 1): ForumAuthoritySnapshot["rows"][number] => {
  const r = { issuedAt: time - 10, ...row, sig: "pending" };
  const p = parseForumAuthority(kind, r); assert.ok(p);
  const signingPrincipal = kind === "object" ? String((row as { owner: string }).owner) : p.signer;
  const sig = ownerSignRow(secret(key), signingPrincipal, forumAuthorityRowPurpose(kind, p.bytes), p.bytes, pub(key));
  assert.ok(sig, kind);
  r.sig = sig;
  return { kind, soul: p.soul, record: r };
};
const owned = (target = object, key = 1) => sign("object", { object: target, owner: pub(key) }, key);
const direct = (kind: "see" | "post" = "see", stated = 1, hamState = 1) => sign(kind, { owner, object, accessor: helper, stated, hamState, from: time - 1, until: time + 100 });
const member = (role: "member" | "set", stated = 1, cancels: string[] = [], hamState = 1) => sign("membership", { role, predicate: "same-group", set: setId, member: helper, setOwner: owner, stated, hamState, cancels }, role === "member" ? 2 : 1);
const binding = (stated = 1, cancels: string[] = [], hamState = 1) => sign("object-set", { owner, object, predicate: "same-group", set: setId, stated, hamState, cancels });
const group = () => [owned(), member("member"), member("set"), binding()];
function cancel(kind: "membership" | "object-set", cancelId = "a".repeat(64), key = 1) {
  const ref = kind === "membership" ? member("member") : binding();
  return sign("cancel", { kind, rowSoul: ref.soul, cancelId, prior: [], signer: pub(key), predicate: "same-group", set: setId,
    member: helper, setOwner: owner, ...(kind === "object-set" ? { object } : {}) }, key);
}
const snapshot = (rows: ForumAuthoritySnapshot["rows"], at = time): ForumAuthoritySnapshot => ({ completeThrough: at,
  history: { completeThrough: at, links: [], accounts: [owner, helper, outsider].map(principal => ({ principal, rotations: [], revocations: [], genesisEpubBindings: [] })) }, rows });
const need: ForumNeed = { id: object, forumId: forum, subject: outsider, body: "need", stated: 1, severity: "need", ts: time, hamState: 1 };
const offerInput = { writer: helper, need, body: "help", now: time, entropy: "f".repeat(32) };

for (const c of vectors.cases) test(`upstream forum admission: ${c.name}`, async () => {
  type Step = { op: string; row?: unknown; record?: unknown; rotations?: string; object?: string; accessor?: string; allowed?: boolean; reason?: string };
  const a = createTestForumAuthority(config, () => time), rows: ForumAuthoritySnapshot["rows"][number][] = [];
  const rotations = new Map<string, unknown[]>();
  for (const step of c.steps as Step[]) {
    const kind = ({ put: "object", "admit-member": "membership", "admit-object-set": "object-set", "admit-cancel": "cancel", admit: "see" } as Record<string, AuthorityKind>)[step.op];
    if (kind) {
      const row = step.record ?? step.row, parsed = parseForumAuthority(kind, row); assert.ok(parsed, step.op);
      rows.push({ kind, soul: parsed.soul, record: row });
      if (step.rotations === "rotated") rotations.set(parsed.signer, vectors.context.rotationSets.rotated);
    } else if (step.op === "check-forum") {
      const input = snapshot(rows);
      const source = { ...input, history: { completeThrough: time, links: [],
        accounts: vectors.context.authenticatedAccounts.map(principal => ({ principal, rotations: rotations.get(principal) ?? [], revocations: [], genesisEpubBindings: [] })) } };
      assert.ok((await a.refresh(source, time)).ok);
      // Source fixtures use separate Check clocks. This graph binds admission
      // and Check to the same instant; compare allow/deny at that instant.
      assert.equal(checkForumSee(a.graph, step.object!, step.accessor!, time).allowed, step.allowed);
    }
  }
});

test("null account rotations fail closed", async () => {
  const a = createTestForumAuthority(config, () => time);
  const snap = snapshot([owned(forum)]);
  const result = await a.refresh({
    ...snap,
    history: {
      ...snap.history,
      accounts: [{ principal: owner, rotations: null as unknown as readonly unknown[], revocations: [], genesisEpubBindings: [] }],
    },
  }, time);
  assert.equal(result.ok, false);
});

test("unsigned legacy persistence and sample owners cannot enter the authority graph", async () => {
  const legacy = createMemorySeeAcl(); legacy.putObject(object, owner); legacy.stateSeeGrant(owner, { claimId: object, accessor: helper, from: 0, until: time + 100 });
  const a = createTestForumAuthority(config, () => time);
  assert.equal((await a.refresh(legacy.snapshot() as unknown as ForumAuthoritySnapshot, time)).ok, false);
  assert.equal(a.graph.ownerOf(object, time), undefined);
  assert.equal("putObject" in a.graph, false);
  const s = snapshot([{ kind: "object", soul: object, record: { object, owner } }]);
  assert.ok((await a.refresh(s, time)).ok); assert.equal(a.graph.hasObject(object, time), false);
  assert.equal(legacy.ownerOf(object, 1000), owner); // No destructive legacy migration.
});

test("signed ownership is required and collisions/wrong transport souls deny", async () => {
  const a = createTestForumAuthority(config, () => time);
  assert.ok((await a.refresh(snapshot([direct()]), time)).ok); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  const good = owned();
  for (const bad of [{ ...good, soul: id("need", 1, "2") }, { ...good, record: { ...(good.record as object), owner: outsider } }, { ...good, record: { ...(good.record as object), sig: "forged" } }]) {
    await a.refresh(snapshot([bad, direct()]), time); assert.equal(a.graph.hasObject(object, time), false);
  }
  await a.refresh(snapshot([direct(), good]), time); assert.equal(a.graph.ownerOf(object, time), owner);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
});

test("group admission needs both assents plus exact owner-signed binding", async () => {
  const a = createTestForumAuthority(config, () => time), rows = group();
  for (const missing of [0, 1, 2, 3]) {
    await a.refresh(snapshot(rows.filter((_, i) => i !== missing)), time);
    assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  }
  await a.refresh(snapshot(rows), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).reason, "same-group");
  assert.equal(checkForumSee(a.graph, object, outsider, time).allowed, false);
  assert.equal(checkSee(a.graph, object, helper, time).allowed, false);
  assert.equal(a.graph.checkPost(object, helper, time).allowed, false);
});

test("direct, post and group cancellations remain independent", async () => {
  const a = createTestForumAuthority(config, () => time), rows = [...group(), direct(), direct("post")];
  await a.refresh(snapshot([...rows, direct("see", 0)]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).reason, "same-group");
  assert.equal(a.graph.checkPost(object, helper, time).allowed, true);
  await a.refresh(snapshot([...rows, cancel("membership")]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).reason, "see-grant");
  await a.refresh(snapshot([...rows, direct("see", 0), cancel("membership"), direct("post", 0)]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  assert.equal(a.graph.checkPost(object, helper, time).allowed, false);
});

test("cancel-before-join and high-HAM unobserved rejoin cannot erase cancellation", async () => {
  const a = createTestForumAuthority(config, () => time), revoked = cancel("membership", "a".repeat(64), 2);
  const rows = [revoked, ...group(), member("member", 1, [], 100), member("set", 1, [], 100)];
  await a.refresh(snapshot(rows), time); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  await a.refresh(snapshot([...rows, member("member", 1, ["a".repeat(64)], 101), member("set", 1, ["a".repeat(64)], 101)]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
  await a.refresh(snapshot([...group(), cancel("object-set")]), time); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
});

test("offer preparation and acceptance both use live group authority and never mint ownership", async () => {
  const a = createTestForumAuthority(config, () => time); await a.refresh(snapshot(group()), time);
  const offer = offerForumHelp({ ...offerInput, graph: a.graph }); assert.ok(offer.ok && offer.offer);
  assert.equal(a.graph.ownerOf(offer.offer.id, time), undefined);
  const input = { graph: a.graph, writer: owner, need, offer: offer.offer, postedOffers: new Map([[offer.offer.id, offer.offer]]), now: time };
  assert.ok(acceptForumOffer(input).ok);
  await a.refresh(snapshot([...group(), cancel("object-set")]), time);
  assert.equal(acceptForumOffer(input).ok, false); assert.equal(offerForumHelp({ ...offerInput, graph: a.graph }).ok, false);
});

test("expired clocks, missing/forked history and in-flight refreshes revoke old authority", async () => {
  let now = time;
  const a = createTestForumAuthority(config, () => now), s = snapshot(group()); await a.refresh(s, time);
  now++;
  assert.equal(checkForumSee(a.graph, object, helper, now).allowed, true);
  assert.equal(a.graph.ownerOf(object, now), owner);
  now = time;
  const pending = a.refresh(s, time); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  a.invalidate(); assert.equal((await pending).ok, false);
  const missing = { ...s, history: { ...s.history, accounts: [] } };
  assert.equal((await a.refresh(missing, time)).ok, false); assert.equal(a.graph.ownerOf(object, time), undefined);
  for (const t of [NaN, Infinity, -1, -0, time + .1]) assert.equal(checkForumSee(a.graph, object, helper, t).allowed, false);
});

test("snapshot mutation during verification and superseded refresh cannot install stale grants", async () => {
  const a = createTestForumAuthority(config, () => time), rows = group(), s = snapshot(rows);
  const pending = a.refresh(s, time); rows.length = 0;
  assert.ok((await pending).ok); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
  const first = a.refresh(snapshot(group()), time), second = a.refresh(snapshot([owned()]), time);
  await Promise.all([first, second]); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
});

test("Squad uses the isolated provider, not legacy ACL hydration or implicit chat admission", () => {
  const page = readFileSync("app/feed/squad/page.tsx", "utf8"), component = readFileSync("components/SquadForum.tsx", "utf8");
  assert.match(page, /ForumAuthorityProvider/); assert.doesNotMatch(page, /SeeAclProvider|MeshAclSync/);
  assert.doesNotMatch(component, /admitFeedNode|see\.acl|see\.persist|overlaySeeGraph/);
  const coordination = readFileSync("lib/use-squad-forum-coordination.ts", "utf8");
  assert.match(component, /useSquadForumCoordination/);
  assert.doesNotMatch(component, /publishBrowserForumRecord|observeUnlockedForumSigner|putForumSoul|useGunPeer/);
  assert.doesNotMatch(coordination, /admitFeedNode|see\.acl|see\.persist|overlaySeeGraph/);
  assert.doesNotMatch(coordination, /sampleAcl|admitPilotRoster|forum-squad-fixture/);
  assert.match(coordination, /liveEnabled \? authority\?\.graph \?\? null : null/);
  assert.match(coordination, /publishBrowserForumRecord/);
  const signer = readFileSync("lib/identity/browser-forum-signer.ts", "utf8");
  assert.match(signer, /publishForumAuthorized/);
  assert.doesNotMatch(component + coordination, /getMeshKey|signForumRecord|\.put\(/);
});

import { recoveryId } from "./forum-recovery-records";
const rotatedSnapshot = (rows: ForumAuthoritySnapshot["rows"]): ForumAuthoritySnapshot => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  return { ...snapshot(rows), history: { completeThrough: time, links: [], accounts: [owner, helper].map(principal => ({
    principal, rotations: principal === owner ? [rotation] : [], revocations: [], genesisEpubBindings: [] })) } };
};
async function attest(row: ForumAuthoritySnapshot["rows"][number], signingKey = 7) {
  const p = parseForumAuthority(row.kind, row.record)!;
  const {jwk:key, signInput} = witnessFixture(signingKey, "test-witness", 0, time + 1000);
  const input = b64(JSON.stringify({ alg: "ES384", kid: key.kid })) + "." + b64(JSON.stringify({ typ: "sociacl-acl-attest-v1", principal: p.signer,
    recordId: await recoveryId(p.bytes), iat: p.row.issuedAt, exp: p.row.issuedAt + 600 }));
  const token = signInput(input);
  return { key, row: { ...row, record: { ...(row.record as object), attest: token } } };
}

test("successor-key re-grant wins over a retired-key cancel on a warm production floor", async () => {
  const { memoryFloorStore } = await import("./forum-authority.test-helpers");
  const { createForumAuthority, FORUM_AUTHORITY_CONFIG: prodConfig } = await import("./forum-authority");
  const evaluatedAt = time + 1_000;
  const oldCancel = sign("see", { owner, object, accessor: helper, stated: 0, hamState: 10, from: 0, until: evaluatedAt + 100, issuedAt: time - 40 });
  const floor = memoryFloorStore();
  const authority = createForumAuthority(prodConfig, () => evaluatedAt, floor);
  const newObject = sign("object", { object, owner }, 2);
  const newGrant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 9, from: 0, until: evaluatedAt + 100 }, 2);
  const rotated = rotatedSnapshot([newObject, newGrant, oldCancel]);
  assert.ok((await authority.refresh({ ...rotated, completeThrough: evaluatedAt }, evaluatedAt)).ok);
  assert.equal(checkForumSee(authority.graph, object, helper, evaluatedAt).allowed, true);
  assert.equal(authority.graph.ownerOf(object, evaluatedAt + 1), owner);
});

test("successor-key grant beats a historical cancel signed under the prior key", async () => {
  const oldCancel = sign("see", { owner, object, accessor: helper, stated: 0, hamState: 10, from: 0, until: time + 100, issuedAt: time - 40 });
  const a = createTestForumAuthority(config, () => time);
  const newObject = sign("object", { object, owner }, 2), newGrant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 9, from: 0, until: time + 100 }, 2);
  assert.ok((await a.refresh(rotatedSnapshot([newObject, newGrant, oldCancel]), time)).ok);
  assert.equal(a.graph.ownerOf(object, time), owner);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
});

function observedAuthority(row: ForumAuthoritySnapshot["rows"][number], acceptedAt: number) {
  const p = parseForumAuthority(row.kind, row.record)!;
  const signer = parsePrincipalId(p.signer);
  assert.ok(signer.ok);
  const bytes = ownerAcceptanceReceiptBytes("s3rch-forum-test", signer.value,
    forumAuthorityRowPurpose(p.kind, p.bytes), p.bytes, p.row.sig, acceptedAt);
  assert.ok(bytes.ok);
  const sig = b64(p384.sign(bytes.value, secret(7), { prehash: true, lowS: true, format: "compact" }));
  return { ...row, acceptance: { observerKey: pub(7), acceptedAt, sig } };
}

test("receipt-backed authority carries ownership, access and its cancellation through rotation", async () => {
  const observer = parsePrincipalId(pub(7));
  assert.ok(observer.ok);
  const authority = createTestForumAuthority({ acceptance: { audience: "s3rch-forum-test", observerKeys: [observer.value] } }, () => time);
  const issuedAt = time - 40;
  const oldOwner = observedAuthority(sign("object", { object, owner, issuedAt }), issuedAt + 1);
  const see = { owner, object, accessor: helper, from: 0, until: time + 100, issuedAt };
  const oldGrant = observedAuthority(sign("see", { ...see, stated: 1, hamState: 3 }), issuedAt + 1);
  const cancel = sign("see", { ...see, stated: 0, hamState: 4, issuedAt: issuedAt + 2 });
  const oldCancel = observedAuthority(cancel, issuedAt + 3);
  assert.ok((await authority.refresh(rotatedSnapshot([oldOwner, oldGrant]), time)).ok);
  assert.equal(authority.graph.ownerOf(object, time), owner);
  assert.equal(checkForumSee(authority.graph, object, helper, time).allowed, true);
  assert.ok((await authority.refresh(rotatedSnapshot([oldCancel, oldGrant, oldOwner]), time)).ok);
  assert.equal(checkForumSee(authority.graph, object, helper, time).allowed, false);
  assert.equal(authority.graph.principalForKey(owner, time), null);
  const unrelated = id("need", 1, "2");
  const currentOwner = sign("object", { object: unrelated, owner }, 2);
  const unrelatedGrant = sign("see", { ...see, object: unrelated, stated: 1, hamState: 1, issuedAt: time }, 2);
  const incomplete = await authority.refresh(rotatedSnapshot([oldGrant, oldOwner, cancel, currentOwner, unrelatedGrant]), time);
  assert.ok(incomplete.ok);
  assert.deepEqual(incomplete.diagnostics, []);
  assert.equal(authority.graph.ownerOf(object, time), owner);
  assert.equal(checkForumSee(authority.graph, object, helper, time).allowed, false);
  assert.equal(checkForumSee(authority.graph, unrelated, helper, time).allowed, true);
  const successor = sign("see", { ...see, stated: 1, hamState: 1, issuedAt: time }, 2);
  assert.ok((await authority.refresh(rotatedSnapshot([oldOwner, oldGrant, cancel, successor]), time)).ok);
  assert.equal(checkForumSee(authority.graph, object, helper, time).allowed, true);
});

test("independently accepted grants respect the owner's signing-key order", async () => {
  const observer = parsePrincipalId(pub(7));
  assert.ok(observer.ok);
  const authority = createTestForumAuthority({ acceptance: { audience: "s3rch-forum-test", observerKeys: [observer.value] } }, () => time);
  const first = mintOwnerForumRotation({ owner: 1, prev: 1, next: 2, at: time - 30 });
  const second = mintOwnerForumRotation({
    owner: 1, prev: 2, next: 4, at: time - 10, seq: 2, prevId: ownerRotateChainTip([first]),
  });
  const fields = { owner, object, accessor: outsider, from: 0, until: time + 100 };
  const original = observedAuthority(sign("see", { ...fields, stated: 1, hamState: 1, issuedAt: time - 50 }), time - 49);
  const priorCancel = observedAuthority(sign("see", { ...fields, stated: 0, hamState: 2, issuedAt: time - 40 }), time - 39);
  const successorGrant = observedAuthority(sign("see", { ...fields, stated: 1, hamState: 1, issuedAt: time - 20 }, 2), time - 19);
  const currentOwner = sign("object", { object, owner }, 4);
  const input = snapshot([currentOwner, original, priorCancel, successorGrant]);
  const history = { ...input.history, accounts: input.history.accounts.map(account =>
    account.principal === owner ? { ...account, rotations: [first, second] } : account) };
  for (const rows of [input.rows, [...input.rows].reverse()]) {
    const result = await authority.refresh({ ...input, rows, history }, time);
    assert.ok(result.ok);
    assert.deepEqual(result.diagnostics, []);
    assert.equal(checkForumSee(authority.graph, object, outsider, time).allowed, true);
  }
});

test("after owner key rotation, retired-key grants reject and current-key grants accept", async () => {
  const a = createTestForumAuthority(config, () => time);
  const currentObject = sign("object", { object, owner }, 2);
  const newGrant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 2);
  const oldGrant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 1, from: time - 1, until: time + 100, issuedAt: time - 40 }, 1);
  assert.ok((await a.refresh(rotatedSnapshot([currentObject, newGrant]), time)).ok);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
  await a.refresh(rotatedSnapshot([currentObject, oldGrant]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
});

test("missing recovery evidence denies ownership and forged witness cannot preserve an old cancellation", async () => {
  const a = createTestForumAuthority(config, () => time);
  const input = rotatedSnapshot([sign("object", { object, owner }, 2)]);
  // A witnessed transition with missing authorizer evidence must not emit a key.
  const gap = { ...vectors.context.rotationSets.rotated[0], nextSig: "forged" };
  const missing = { ...input, history: { ...input.history, accounts: input.history.accounts.map(a => a.principal === owner ? { ...a, rotations: [gap] } : a), links: [] } };
  assert.equal((await a.refresh(missing, time)).ok, false);
  assert.equal(a.graph.ownerOf(object, time), undefined);
  const forgedRow = sign("see", { owner, object, accessor: helper, stated: 0, hamState: 99, from: 0, until: time + 100, issuedAt: time - 40 });
  const forged = { ...forgedRow, record: { ...(forgedRow.record as object), sig: "forged" } };
  const good = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 1, from: 0, until: time + 100 }, 2);
  await a.refresh(rotatedSnapshot([sign("object", { object, owner }, 2), good, forged]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
});

test("grant windows and cancellation tie-breaks are independent of arrival order", async () => {
  const a = createTestForumAuthority(config, () => time), allow = direct(), stop = direct("see", 0);
  for (const rows of [[owned(), allow, stop], [stop, owned(), allow]]) {
    await a.refresh(snapshot(rows), time); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  }
  for (const window of [{ from: time + 1, until: time + 2 }, { from: time - 1, until: time }]) {
    const row = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 1, ...window });
    await a.refresh(snapshot([owned(), row]), time); assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  }
});

test("getters, oversized lists and stale watermarks never establish authority", async () => {
  let reads = 0;
  const a = createTestForumAuthority(config, () => time);
  const r = Object.defineProperty({}, "kind", { get() { reads++; return "object"; } });
  await a.refresh(snapshot([r] as unknown as ForumAuthoritySnapshot["rows"]), time); assert.equal(a.graph.hasObject(object, time), false);
  assert.equal(reads, 0);
  assert.equal((await a.refresh(snapshot(Array(1025).fill(owned())), time)).ok, false);
  assert.equal((await a.refresh({ ...snapshot(group()), completeThrough: time - 1 }, time)).ok, false);
});

 test("direct Check cannot bypass exact-time binding through owner or grant shortcuts", async () => {
  const a = createTestForumAuthority(config, () => time); await a.refresh(snapshot([owned(), direct()]), time);
  assert.equal(checkSee(a.graph, object, owner, time).allowed, true);
  assert.equal(checkSee(a.graph, object, owner, time - 1).allowed, false);
  assert.equal(checkSee(a.graph, object, helper, time - 1).allowed, false);
});

test("complete cancellation history must include predecessors and cannot cycle", async () => {
  const a = createTestForumAuthority(config, () => time), first = cancel("membership");
  const linked = (id: string, prior: string[]) => sign("cancel", { ...(first.record as object), cancelId: id, prior });
  const second = linked("b".repeat(64), ["a".repeat(64)]);
  assert.equal((await a.refresh(snapshot([...group(), second]), time)).ok, false);
  assert.ok((await a.refresh(snapshot([second, ...group(), first]), time)).ok);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  assert.equal((await a.refresh(snapshot([...group(), second, linked("a".repeat(64), ["b".repeat(64)])]), time)).ok, false);
});

test("an incomplete verified cancellation chain holds only its group scope", async () => {
  const observer = parsePrincipalId(pub(7));
  assert.ok(observer.ok);
  const a = createTestForumAuthority({ acceptance: { audience: "s3rch-forum-test", observerKeys: [observer.value] } }, () => time);
  const base = cancel("membership");
  const pending = sign("cancel", { ...(base.record as object), prior: ["b".repeat(64)] });
  const unrelated = id("need", 1, "2");
  const input = snapshot([...group(), pending, owned(unrelated), sign("see", {
    owner, object: unrelated, accessor: helper, stated: 1, hamState: 1, from: 0, until: time + 100,
  })]);
  const result = await a.refresh(input, time);
  assert.ok(result.ok);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, false);
  assert.equal(checkForumSee(a.graph, unrelated, helper, time).allowed, true);
});

import { offerCancelAwaitingKeys, offerSeeWait, authorizeForumOffer } from "../forum-squad";

test("offer cancellations check authenticated ownership at the graph evaluation second", async () => {
  const authority = createTestForumAuthority(config, () => time);
  const input = { graph: authority.graph, need, needId: need.id };
  assert.equal(offerCancelAwaitingKeys({ ...input, now: time }), true);
  assert.ok((await authority.refresh(snapshot([owned()]), time)).ok);
  assert.equal(offerCancelAwaitingKeys({ ...input, now: time - 1 }), true);
  assert.equal(offerCancelAwaitingKeys({ ...input, now: time }), false);
});
test("receive paths defer offers until signed grants arrive, then recheck the same helper", async () => {
  const a = createTestForumAuthority(config, () => time); await a.refresh(snapshot(group()), time);
  const prepared = offerForumHelp({ ...offerInput, graph: a.graph }); assert.ok(prepared.ok && prepared.offer);
  const offer = prepared.offer;
  await a.refresh(snapshot([owned()]), time);
  assert.equal(offerSeeWait({ graph: a.graph, need, offer, now: time }), true);
  assert.equal(authorizeForumOffer(offer, helper, forum, { owner, subject: need.subject }, { graph: a.graph, need, now: time }), false);
  await a.refresh(snapshot(group()), time);
  assert.equal(offerSeeWait({ graph: a.graph, need, offer, now: time }), false);
  assert.equal(authorizeForumOffer(offer, helper, forum, { owner, subject: need.subject }, { graph: a.graph, need, now: time }), true);
  await a.refresh(snapshot([...group(), cancel("object-set")]), time);
  assert.equal(offerSeeWait({ graph: a.graph, need, offer, now: time }), false);
  assert.equal(authorizeForumOffer(offer, helper, forum, { owner, subject: need.subject }, { graph: a.graph, need, now: time }), false);
  a.invalidate(); assert.equal(offerSeeWait({ graph: a.graph, need, offer, now: time }), true);
});

const issued = (row: ForumAuthoritySnapshot["rows"][number], issuedAt: number) =>
  sign(row.kind, { ...(row.record as Record<string, unknown>), issuedAt },
    row.kind === "membership" && (row.record as { role: string }).role === "member" ? 2 : 1);

for (const [name, rows, futureIndex, check] of [
  ["object", [owned(), direct()], 0, "see"],
  ["see", [owned(), direct()], 1, "see"],
  ["post", [owned(), direct("post")], 1, "post"],
  ["member assent", group(), 1, "forum"],
  ["set assent", group(), 2, "forum"],
  ["object-set", group(), 3, "forum"],
] as const) test(`future-issued ${name} cannot authorize before its issuance boundary`, async () => {
  let now = time;
  const a = createTestForumAuthority(config, () => now);
  const records = rows.map((row, index) => index === futureIndex ? issued(row, time + 1) : row);
  const allowed = () => (check === "post" ? a.graph.checkPost(object, helper, now) :
    check === "see" ? checkSee(a.graph, object, helper, now) : checkForumSee(a.graph, object, helper, now)).allowed;
  const result = await a.refresh(snapshot(records, now), now);
  assert.ok(result.ok);
  assert.deepEqual(result.diagnostics, [{ index: futureIndex, reason: "future-record" }]);
  assert.equal(allowed(), false);
  now++;
  assert.ok((await a.refresh(snapshot(records, now), now)).ok);
  assert.equal(allowed(), true);
});

for (const row of [direct("see", 0, 2), direct("post", 0, 2), member("member", 0, [], 2),
  member("set", 0, [], 2), binding(0, [], 2), cancel("membership"), cancel("object-set")]) {
  test(`future-issued cancellation is inactive: ${row.kind} ${(row.record as { role?: string; kind?: string }).role ?? (row.record as { kind?: string }).kind ?? ""}`, async () => {
    let now = time;
    const a = createTestForumAuthority(config, () => now);
    const directKind = row.kind === "see" || row.kind === "post" ? row.kind : null;
    const rows = [...(directKind ? [owned(), direct(directKind)] : group()), issued(row, time + 1)];
    const allowed = () => (directKind === "post" ? a.graph.checkPost(object, helper, now) :
      checkForumSee(a.graph, object, helper, now)).allowed;
    const result = await a.refresh(snapshot(rows, now), now);
    assert.ok(result.ok);
    assert.equal(result.diagnostics.at(-1)?.reason, "future-record");
    assert.equal(allowed(), true);
    now++;
    assert.ok((await a.refresh(snapshot(rows, now), now)).ok);
    assert.equal(allowed(), false);
  });
}

test("cancellation tail survives its self-echo but rechecks current authority and parent state", async () => {
  const a = createTestForumAuthority(config, () => time);
  await a.refresh(snapshot([owned(), direct()]), time);
  const offered = offerForumHelp({ ...offerInput, graph: a.graph });
  assert.ok(offered.ok && offered.offer);
  const offer = offered.offer;
  const posted = new Map([[offer.id, offer]]);
  let parent = need;
  const input = () => ({ graph: a.graph, writer: owner, need: parent, offer, postedOffers: posted, now: time });
  const declined = declineForumOffer(input());
  assert.ok(declined.ok && declined.offer);
  const record = declined.offer;
  let puts = 0;
  assert.equal(await publishForumAuthorized({ record, authorized: () => declineForumOffer(input()).ok,
    sign: async () => "signature", put: () => { puts++; return true; } }), "signed");
  let finish!: (sig: string) => void;
  const tail = () => publishForumAuthorized({ record,
    authorized: () => continueForumOfferCancellation(input()).ok,
    sign: () => new Promise<string>(resolve => { finish = resolve; }),
    put: () => { puts++; return true; } });
  const pending = tail();
  posted.set(offer.id, record); // First put echoes while the tail is signing.
  assert.equal(declineForumOffer(input()).ok, false);
  finish("signature");
  assert.equal(await pending, "signed");
  assert.equal(puts, 2);
  for (const changed of [{ ...record, body: "different" }, { ...record, artifacts: object },
    { ...record, need: id("need", 1, "2") }]) {
    posted.set(offer.id, changed);
    assert.equal(continueForumOfferCancellation(input()).ok, false);
  }
  posted.set(offer.id, record);
  assert.equal(continueForumOfferCancellation({ ...input(), writer: helper }).ok, false);
  const closed = tail();
  parent = { ...need, stated: 0 };
  finish("signature");
  assert.equal(await closed, "denied");
  parent = need;
  const revoked = tail();
  a.invalidate();
  finish("signature");
  assert.equal(await revoked, "denied");
  assert.equal(puts, 2);
});

test("drawer key lookup requires authenticated delegate history and current evaluation time", async () => {
  let now = time;
  const a = createTestForumAuthority(config, () => now);
  const source = snapshot([owned(), direct(), direct("post")]);
  const missing = { ...source, history: { ...source.history,
    accounts: source.history.accounts.filter(account => account.principal !== helper) } };
  assert.ok((await a.refresh(missing, time)).ok);
  assert.equal(a.graph.writerKey(helper, time - 1, time), null);
  assert.equal(a.graph.principalForKey(helper, time), null);
  assert.equal(a.graph.writerKey(owner, time - 1, time), owner);
  await a.refresh(source, time);
  assert.equal(a.graph.writerKey(helper, time - 1, time), helper);
  assert.equal(a.graph.writerKey(helper, time + 1, time), null);
  const ids = a.graph.ownedObjects(owner, time) as string[];
  ids.length = 0;
  assert.deepEqual(a.graph.ownedObjects(owner, time), [object]);
  now++;
  assert.equal(a.graph.writerKey(helper, time - 1, now), null);
  assert.equal(a.graph.principalForKey(helper, now), null);
  assert.deepEqual(a.graph.ownedObjects(owner, time), [object]);
});

test("a key shared by two authenticated principals has no inferred publication identity", async () => {
  const a = createTestForumAuthority(config, () => time);
  const rows = [sign("object", { object, owner }, 2),
    sign("see", { owner, object, accessor: helper, stated: 1, hamState: 1, from: 0, until: time + 100 }, 2)];
  assert.ok((await a.refresh(rotatedSnapshot(rows), time)).ok);
  assert.equal(a.graph.writerKey(owner, time - 1, time), helper);
  assert.equal(a.graph.writerKey(helper, time - 1, time), helper);
  assert.equal(a.graph.principalForKey(helper, time), null);
});

test("roster principals resolve from authenticated history before owning objects or receiving grants", async () => {
  const a = createTestForumAuthority(config, () => time);
  assert.ok((await a.refresh(snapshot([owned(forum)]), time)).ok);
  assert.equal(a.graph.writerKey(outsider, time, time), outsider);
  assert.equal(a.graph.principalForKey(outsider, time), outsider);
  assert.equal(a.graph.checkPost(forum, outsider, time).allowed, false);
  assert.equal(a.graph.checkForumSee(forum, outsider, time).allowed, false);
  a.invalidate(); assert.equal(a.graph.writerKey(outsider, time, time), null);
});


test("polled source admits signed authority and withdraws it on a failed next read", async t => {
  const { createForumAuthoritySource } = await import("../forum-authority-source");
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: time * 1000 });
  const source = createForumAuthoritySource({ config, read: async at => {
    if (at !== time) throw Error("history service unavailable");
    return snapshot([owned(), direct()], at);
  } });
  const authority = createTestForumAuthority(source.config);
  let refreshed: Promise<unknown> | undefined;
  const stop = source.subscribe((input, at) => {
    if (input) refreshed = authority.refresh(input, at);
    else authority.invalidate();
  });
  for (let n = 0; n < 8; n++) await Promise.resolve();
  await refreshed;
  assert.equal(authority.graph.checkDirectSee(object, helper, time).allowed, true);
  t.mock.timers.tick(1000);
  for (let n = 0; n < 8; n++) await Promise.resolve();
  assert.equal(authority.graph.checkDirectSee(object, helper, time + 1).allowed, false);
  assert.equal(authority.graph.ownerOf(object, time + 1), undefined);
  stop();
});

test("retained retired ownership is excluded while reissued current ownership resolves", async () => {
  const a = createTestForumAuthority(config, () => time);
  const oldObject = sign("object", { object, owner, issuedAt: time - 40 });
  const currentObject = sign("object", { object, owner }, 2);
  const accepted = await a.refresh(rotatedSnapshot([oldObject, currentObject]), time);
  assert.ok(accepted.ok); assert.ok(accepted.diagnostics.some(d => d.reason === "retired-key"));
  assert.equal(a.graph.ownerOf(object, time), owner);
  assert.equal(a.graph.writerKey(owner, time, time), helper);
  const onlyRetired = await a.refresh(rotatedSnapshot([oldObject]), time);
  assert.ok(onlyRetired.ok); assert.equal(a.graph.ownerOf(object, time), undefined);
});

test("parallel forum refreshes do not share mutable authority state", async () => {
  const { memoryFloorStore, createTestForumAuthority: testAuthority } = await import("./forum-authority.test-helpers");
  const floor = memoryFloorStore();
  const clock = () => time;
  const forumA = id("forum", 10, "a");
  const forumB = id("forum", 11, "b");
  const ownerA = pub(10);
  const ownerB = pub(11);
  const snap = (rows: ForumAuthoritySnapshot["rows"], principal: string): ForumAuthoritySnapshot => ({
    completeThrough: time,
    rows,
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal, rotations: [], revocations: [], genesisEpubBindings: [] }],
    },
  });
  const snapA = snap([sign("object", { object: forumA, owner: ownerA }, 10)], ownerA);
  const snapB = snap([sign("object", { object: forumB, owner: ownerB }, 11)], ownerB);
  const a = testAuthority(config, clock, floor);
  const b = testAuthority(config, clock, floor);
  const [ra, rb] = await Promise.all([a.refresh(snapA, time), b.refresh(snapB, time)]);
  assert.ok(ra.ok && rb.ok);
  assert.equal(a.graph.ownerOf(forumA, time), ownerA);
  assert.equal(a.graph.ownerOf(forumB, time), undefined);
  assert.equal(b.graph.ownerOf(forumB, time), ownerB);
  assert.equal(b.graph.ownerOf(forumA, time), undefined);
});

test("report hops require separate destination admission and lose access on signed cancellation", async () => {
  const reader = pub(55), ownerId = pub(54);
  const destination = (tail: string) => ({ owner: ownerId, forumId: id("forum", 54, tail), label: tail });
  const path = { squad: destination("a"), fleet: destination("b"), command: destination("c") };
  const report = buildForumStatement({ forumId: path.squad.forumId, author: ownerId, now: time,
    entropy: "e".repeat(32), extras: ["report"], body: "Status" })!;
  const grant = (kind: "see" | "post", object: string, stated = 1) => sign(kind, { owner: ownerId, object, accessor: reader,
    from: time - 1, until: time + 100, issuedAt: time - 1, hamState: stated ? 1 : 2, stated }, 54);
  const rows = [report.id, ...Object.values(path).map(f => f.forumId)].flatMap(id => [owned(id, 54), grant("see", id)]);
  const authority = createTestForumAuthority(config, () => time);
  async function refresh() {
    const input = snapshot(rows);
    const accounts = [ownerId, reader].map(principal => ({ principal, rotations: [], revocations: [], genesisEpubBindings: [] }));
    const result = await authority.refresh({ ...input, history: { ...input.history, accounts } }, time);
    assert.ok(result.ok); assert.deepEqual(result.diagnostics, []);
  }
  rows.push(grant("post", path.fleet.forumId)); await refresh();
  assert.ok(canForward(authority.graph, path, "fleet", report, reader, time));
  assert.equal(canForward(authority.graph, path, "command", report, reader, time), false);
  rows.push(grant("post", path.command.forumId)); await refresh();
  assert.ok(canForward(authority.graph, path, "command", report, reader, time));
  rows.push(grant("see", path.fleet.forumId, 0)); await refresh();
  assert.equal(canForward(authority.graph, path, "command", report, reader, time), false);
});

test("ownerOf fails closed past the maximum evaluation age", async () => {
  const a = createTestForumAuthority(config, () => time);
  await a.refresh(snapshot([owned()]), time);
  assert.equal(a.graph.ownerOf(object, time), owner);
  assert.equal(a.graph.ownerOf(object, time + FORUM_AUTHORITY_MAX_EVAL_AGE_SEC), owner);
  assert.equal(a.graph.ownerOf(object, time + FORUM_AUTHORITY_MAX_EVAL_AGE_SEC + 1), undefined);
});

test("k2 re-grant wins over retired k1 see-cancel on warm shared floor", async () => {
  const { memoryFloorStore } = await import("./forum-authority.test-helpers");
  const { createForumAuthority } = await import("./forum-authority");
  const floor = memoryFloorStore();
  const evaluatedAt = time + 1_000;
  const newObject = sign("object", { object, owner }, 2);
  const oldCancel = sign("see", { owner, object, accessor: helper, stated: 0, hamState: 10, from: 0, until: evaluatedAt + 100, issuedAt: time - 40 });
  const newGrant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 9, from: 0, until: evaluatedAt + 100 }, 2);
  const rotated = rotatedSnapshot([newObject, newGrant, oldCancel]);
  const warm = createForumAuthority(config, () => time, floor);
  assert.ok((await warm.refresh({ ...rotated, completeThrough: time }, time)).ok);
  const authority = createForumAuthority(config, () => evaluatedAt, floor);
  assert.ok((await authority.refresh({ ...rotated, completeThrough: evaluatedAt }, evaluatedAt)).ok);
  assert.equal(checkForumSee(authority.graph, object, helper, evaluatedAt).allowed, true);
});

test("k1 cancel cannot beat k2 grant and cannot veto a later k2 re-grant (HAM-independent)", async () => {
  const a = createTestForumAuthority(config, () => time);
  const newObject = sign("object", { object, owner }, 2);
  const k1Cancel = sign("see", { owner, object, accessor: helper, stated: 0, hamState: 12, from: 0, until: time + 100, issuedAt: time - 50 }, 1);
  const k2Grant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 11, from: 0, until: time + 100 }, 2);
  await a.refresh(rotatedSnapshot([newObject, k2Grant, k1Cancel]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
  const k1MaxCancel = sign("see", { owner, object, accessor: helper, stated: 0, hamState: Number.MAX_SAFE_INTEGER, from: 0, until: time + 100, issuedAt: time - 40 }, 1);
  const k2Regrant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: Number.MAX_SAFE_INTEGER, from: 0, until: time + 100 }, 2);
  await a.refresh(rotatedSnapshot([newObject, k2Regrant, k1MaxCancel]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
});

test("revoke then rotate without re-grant stays denied on warm shared floor", async () => {
  const { memoryFloorStore } = await import("./forum-authority.test-helpers");
  const { createForumAuthority } = await import("./forum-authority");
  const evaluatedAt = time + 500;
  const floor = memoryFloorStore();
  const newObject = sign("object", { object, owner }, 2);
  const k1Revoke = sign("see", { owner, object, accessor: helper, stated: 0, hamState: 5, from: 0, until: evaluatedAt + 100, issuedAt: time - 40 }, 1);
  const rotated = rotatedSnapshot([newObject, k1Revoke]);
  const warm = createForumAuthority(config, () => time, floor);
  assert.ok((await warm.refresh({ ...rotated, completeThrough: time }, time)).ok);
  assert.equal(checkForumSee(warm.graph, object, helper, time).allowed, false);
  const authority = createForumAuthority(config, () => evaluatedAt, floor);
  assert.ok((await authority.refresh({ ...rotated, completeThrough: evaluatedAt }, evaluatedAt)).ok);
  assert.equal(checkForumSee(authority.graph, object, helper, evaluatedAt).allowed, false);
});

for (const kind of ["membership", "object-set"] as const) {
  test(`successor-key ${kind} grants supersede retired cancels and preserve their history`, async () => {
    const rows = group().map((row, index) => index === 1 ? row : sign(row.kind, row.record as Record<string, unknown>, 2));
    const cancelId = "a".repeat(64);
    const fields = cancel(kind, cancelId).record as Record<string, unknown>;
    const historical = sign("cancel", { ...fields, issuedAt: time - 40 });
    const current = sign("cancel", { ...fields, cancelId: "b".repeat(64), prior: [cancelId] }, 2);
    const authority = createTestForumAuthority(config, () => time);

    for (const ordered of [[historical, ...rows], [...rows, historical]]) {
      const planned = planForumAuthorityRotationResign(rotatedSnapshot(ordered), owner, pub(2), time);
      assert.ok(!planned.some(intent => intent.kind === "cancel"));
      const first = mintOwnerForumRotation({ at: time - 30 });
      const second = mintOwnerForumRotation({ prev: 2, next: 4, seq: 2, at: time - 5, prevId: ownerRotateChainTip([first]) });
      const base = rotatedSnapshot(ordered);
      const accounts = base.history.accounts.map(account => account.principal === owner
        ? { ...account, rotations: [first, second] } : account);
      const next = planForumAuthorityRotationResign({ ...base, history: { ...base.history, accounts } }, owner, pub(4), time);
      assert.ok(next.some(intent => intent.kind === kind));
      assert.ok(!next.some(intent => intent.kind === "cancel"));
      const refreshed = await authority.refresh(rotatedSnapshot(ordered), time);
      assert.ok(refreshed.ok);
      assert.deepEqual(refreshed.diagnostics, []);
      assert.equal(checkForumSee(authority.graph, object, helper, time).allowed, true);
    }
    assert.ok((await authority.refresh(rotatedSnapshot([current, ...rows, historical]), time)).ok);
    assert.equal(checkForumSee(authority.graph, object, helper, time).allowed, false);
  });
}

test("k1 cancel without a prior grant and issuedAt zero are ignored", async () => {
  const a = createTestForumAuthority(config, () => time);
  const newObject = sign("object", { object, owner }, 2);
  const newGrant = sign("see", { owner, object, accessor: helper, stated: 1, hamState: 1, from: 0, until: time + 100 }, 2);
  const ghostCancel = sign("see", { owner, object, accessor: outsider, stated: 0, hamState: 99, from: 0, until: time + 100, issuedAt: time - 40 }, 1);
  const zeroCancel = sign("see", { owner, object, accessor: helper, stated: 0, hamState: 99, from: 0, until: time + 100, issuedAt: 0 }, 1);
  await a.refresh(rotatedSnapshot([newObject, newGrant, ghostCancel, zeroCancel]), time);
  assert.equal(checkForumSee(a.graph, object, helper, time).allowed, true);
  assert.equal(checkForumSee(a.graph, object, outsider, time).allowed, false);
});
