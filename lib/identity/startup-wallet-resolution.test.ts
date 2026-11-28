import assert from "node:assert/strict";
import test from "node:test";
import wallet from "./vectors/forum-wallet-link.json";
import witnesses from "./vectors/forum-witness.json";
import { linkedCredentialFixture } from "../../scripts/fixtures/linked-session";
import { ownerAccount, ownerKey, signOwnerCredential } from "./fixtures/owner-credential";
import { createStartupWalletResolver, type StartupWalletSource } from "./startup-wallet-resolution";
import type { OwnerCredentialSnapshot } from "./owner-credential-resolution";

const at = 200;
const policy = { allowedDomains: ["s3r.ch"], allowedUris: ["https://s3r.ch/identity/link"], allowedChainIds: ["1"] };
async function fixture() {
  const { credential, link, id, principal } = await linkedCredentialFixture("wallet");
  if (credential.kind !== "wallet") throw Error("Expected wallet");
  const account = ownerAccount(101);
  const snapshot = { completeThrough: at, links: [link], accounts: [account] };
  const resolve = (value: OwnerCredentialSnapshot | null) =>
    createStartupWalletResolver({ read: async () => value }, policy, () => at)(credential.address);
  return { address: credential.address, link, id, principal, account, snapshot, resolve };
}

test("unique owner-signed wallet binding exports only public fields and performs one read", async () => {
  const h = await fixture();
  let reads = 0;
  const source: StartupWalletSource = { read: async (address, now) => {
    reads++;
    assert.equal(address, h.address);
    assert.equal(now, at);
    return { ...h.snapshot, links: [h.link, structuredClone(h.link)] };
  } };
  assert.deepEqual(await createStartupWalletResolver(source, policy, () => at)(h.address), { ok: true,
    binding: { wallet: h.address, principal: h.principal, sea_public_key: h.principal, evaluated_at: at } });
  assert.equal(reads, 1);
});

test("deployment witnesses cannot authenticate a startup wallet binding", async () => {
  const link = wallet.wallet.input;
  const source: StartupWalletSource = { read: async () => ({ completeThrough: link.issuedAt,
    accounts: [{ ...ownerAccount(101), principal: link.principal }], links: [link] }) };
  const legacyPolicy = { ...policy, keys: witnesses.keys, pinnedIssuers: ["https://id.example"] };
  const resolve = createStartupWalletResolver(source, legacyPolicy, () => link.issuedAt);
  assert.deepEqual(await resolve(link.address), { ok: false, reason: "invalid-evidence" });
});

test("rotation requires current owner sign-off and a complete checkpointed chain", async () => {
  const h = await fixture();
  const account = ownerAccount(101, { signer: 102, at: 150 });
  const { link: retained } = await linkedCredentialFixture("wallet", 101, 100, 102);
  const snapshot = { ...h.snapshot, accounts: [account] };
  assert.deepEqual(await h.resolve(snapshot), { ok: false, reason: "no-account" });
  assert.deepEqual(await h.resolve({ ...snapshot, links: [retained] }), { ok: true,
    binding: { wallet: h.address, principal: h.principal, sea_public_key: ownerKey(102), evaluated_at: at } });
  for (const rotations of [[], [{ ...account.rotations[0], prevSig: account.rotations[0].nextSig }], [{ kind: "rotate" }]]) {
    assert.deepEqual(await h.resolve({ ...snapshot, links: [retained], accounts: [{ ...account, rotations }] }),
      { ok: false, reason: "missing-history" });
  }
  const revoke = { v: 1 as const, kind: "revoke" as const, principal: h.principal, linkId: h.id, issuedAt: 120 };
  assert.deepEqual(await h.resolve({ ...snapshot, links: [retained],
    accounts: [{ ...account, revocations: [{ ...revoke, ownerSig: signOwnerCredential(revoke, 101) }] }] }),
  { ok: false, reason: "no-account" });
});

test("missing, stale, oversized, ambiguous and invalid evidence refuse", async () => {
  const h = await fixture();
  const { link: newer } = await linkedCredentialFixture("wallet", 102, 101);
  const cases: [OwnerCredentialSnapshot | null, string][] = [
    [null, "source-unavailable"],
    [{ ...h.snapshot, links: [] }, "no-account"],
    [{ ...h.snapshot, accounts: [] }, "missing-history"],
    [{ ...h.snapshot, completeThrough: at - 1 }, "stale"],
    [{ ...h.snapshot, links: new Array(129).fill(h.link) }, "invalid-evidence"],
    [{ ...h.snapshot, links: [null] }, "invalid-evidence"],
    [{ ...h.snapshot, links: [{ ...h.link, ownerSig: "forged" }] }, "invalid-evidence"],
    [{ ...h.snapshot, links: [{ ...h.link, siwe: { message: "", signature: "" } }] }, "invalid-evidence"],
    [{ ...h.snapshot, accounts: [h.account, h.account] }, "missing-history"],
    [{ ...h.snapshot, links: [h.link, newer], accounts: [h.account, ownerAccount(102)] }, "multiple-accounts"],
  ];
  for (const [snapshot, reason] of cases) assert.deepEqual(await h.resolve(snapshot), { ok: false, reason });
  let now = at;
  const resolve = createStartupWalletResolver({ read: async () => { now++; return h.snapshot; } }, policy, () => now);
  assert.deepEqual(await resolve(h.address), { ok: false, reason: "stale" });
});

test("revoking the latest wallet link does not restore an older link", async () => {
  const h = await fixture();
  const { link: newer, id } = await linkedCredentialFixture("wallet", 101, 101);
  const revoke = { v: 1 as const, kind: "revoke" as const, principal: h.principal, linkId: id, issuedAt: at };
  const result = await h.resolve({ ...h.snapshot, links: [h.link, newer], accounts: [{
    ...h.account, revocations: [{ ...revoke, ownerSig: signOwnerCredential(revoke, 101) }]
  }] });
  assert.deepEqual(result, { ok: false, reason: "no-account" });
});

test("abort, source errors and invalid addresses expose no source details", async () => {
  const { address } = await fixture();
  const resolve = createStartupWalletResolver({ read: async () => { throw Error("private source error"); } }, policy, () => at);
  assert.deepEqual(await resolve(address), { ok: false, reason: "source-unavailable" });
  assert.deepEqual(await resolve("not-a-wallet"), { ok: false, reason: "bad-input" });
  assert.deepEqual(await resolve(address, AbortSignal.abort()), { ok: false, reason: "source-unavailable" });
  assert.deepEqual(await createStartupWalletResolver(null, policy, () => at)(address), { ok: false, reason: "source-unavailable" });
});

test("source cancellation bounds a source that never settles", async () => {
  const { address } = await fixture(), controller = new AbortController();
  let started = false;
  const resolve = createStartupWalletResolver({ read: async () => { started = true; return new Promise(() => {}); } }, policy, () => at);
  const result = resolve(address, controller.signal);
  await Promise.resolve();
  assert.equal(started, true);
  controller.abort();
  assert.deepEqual(await result, { ok: false, reason: "source-unavailable" });
});

test("wallet policy mutation after construction cannot authorize a link", async () => {
  const h = await fixture();
  const invalid = { ...policy, allowedDomains: ["different.example"] };
  const resolve = createStartupWalletResolver({ read: async () => h.snapshot }, invalid, () => at);
  invalid.allowedDomains = policy.allowedDomains;
  assert.deepEqual(await resolve(h.address), { ok: false, reason: "invalid-evidence" });
});
