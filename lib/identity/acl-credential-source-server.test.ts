import test from "node:test";
import assert from "node:assert/strict";
import { linkedCredentialFixture } from "../../scripts/fixtures/linked-session";
import { ownerAccount, signOwnerCredential } from "./fixtures/owner-credential";
import { createAclCredentialSource } from "./acl-credential-source-server";
import { createLinkedSessionAdmission } from "./linked-session-admission";

const at = 200;
async function fixture() {
  const h = await linkedCredentialFixture("oidc");
  if (h.credential.kind !== "oidc") throw Error("Expected OIDC");
  const credential = h.credential;
  const config = { origin: "https://acl.example", tenant: credential.tenant,
    source: "01234567-89ab-cdef-0123-456789abcdee", apiKey: "private-unit-key" };
  const history = { completeThrough: at, links: [h.link] as unknown[], accounts: [ownerAccount(101)] };
  const document = { version: 2, tenant: config.tenant, source: config.source, authorityDigest: "a".repeat(64),
    snapshot: { completeThrough: at, credential: { ...credential }, links: [h.link] as unknown[],
      revocations: [] as unknown[], history } };
  let now = at, status = 200, reads = 0;
  const fetcher: typeof fetch = async (url, options) => {
    reads++;
    assert.equal(String(url), config.origin + "/api/v1/acl/sociacl/credential-source/read");
    assert.equal(new Headers(options?.headers).get("X-Api-Key"), config.apiKey);
    assert.equal(options?.redirect, "error");
    assert.equal(options?.credentials, "omit");
    assert.deepEqual(JSON.parse(String(options?.body)), { version: 2, credential, evaluatedAt: at });
    return Response.json(document, { status });
  };
  const source = createAclCredentialSource(config, fetcher, () => now);
  const admission = createLinkedSessionAdmission({ source, origin: "https://s3r.ch", walletChainIds: [], oidc: [] });
  return { ...h, config, credential, document, source, admission, reads: () => reads,
    advance: () => now++, offline: () => status = 503 };
}

test("complete ACL owner-chain evidence resolves a credential to its SEA key", async () => {
  const h = await fixture();
  assert.deepEqual(await h.admission.resolve(h.credential, at), { key: h.principal, linkId: h.id });
});

test("foreign, stale, incomplete and legacy witness evidence refuse", async () => {
  for (const mode of ["tenant", "source", "stale", "credential", "omitted", "history", "revocations", "offline", "clock", "legacy", "trust"]) {
    const h = await fixture();
    if (mode === "tenant") h.document.tenant = h.config.source;
    if (mode === "source") h.document.source = h.config.tenant;
    if (mode === "stale") h.document.snapshot.completeThrough--;
    if (mode === "credential") h.document.snapshot.credential.sub = "foreign";
    if (mode === "omitted") h.document.snapshot.links = [];
    if (mode === "history") h.document.snapshot.history.accounts = [];
    if (mode === "revocations") h.document.snapshot.revocations = [{}];
    if (mode === "offline") h.offline();
    if (mode === "clock") h.advance();
    if (mode === "legacy") h.document.version = 1;
    if (mode === "trust") Object.assign(h.document, { trust: { pinnedIss: [h.credential.iss] } });
    assert.equal(await h.admission.resolve(h.credential, at), null, mode);
  }
});

test("aborted requests perform no IO", async () => {
  const h = await fixture();
  await assert.rejects(h.source.read(h.credential, at, AbortSignal.abort()));
  assert.equal(h.reads(), 0);
});

test("oversized owner history refuses", async () => {
  const h = await fixture(), account = ownerAccount(101, { signer: 102, at: 150 });
  account.rotations = new Array(33).fill(account.rotations[0]);
  h.document.snapshot.history.accounts = [account];
  assert.equal(await h.admission.resolve(h.credential, at), null);
});

test("revocation completeness is independent of JSON property order", async () => {
  const h = await fixture();
  const row = { v: 1 as const, kind: "revoke" as const, principal: h.principal, linkId: h.id, issuedAt: at };
  const signed = { ...row, ownerSig: signOwnerCredential(row, 101) };
  h.document.snapshot.history.accounts[0].revocations = [signed];
  h.document.snapshot.revocations = [Object.fromEntries(Object.entries(signed).reverse())];
  assert.ok(await h.source.read(h.credential, at, new AbortController().signal));
  assert.equal(await h.admission.resolve(h.credential, at), null);
  h.document.snapshot.revocations = [];
  await assert.rejects(h.source.read(h.credential, at, new AbortController().signal), /revocations/);
});
