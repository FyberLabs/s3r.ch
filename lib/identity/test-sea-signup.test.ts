import { fixtureEnvironment, withSecretFiles } from "../../scripts/secret-file-fixtures";
import { testSquadFixtureToken } from "./test-squad-fixture-token";
import assert from "node:assert/strict";
import test from "node:test";
import { lengthPrefixed, linkId, verifyGenesisEpubRequest, verifyKeySignature } from "sociacl-ids";
import { buildMeshLinkStatement } from "./mesh-link";
import { createSeaPair } from "./sea";
import { parseTestSignupScope, signTestSeaSignup, TEST_SQUAD_FIXTURE, TEST_SQUAD_ROLE } from "./test-sea-signup";
import { siteTestSeaSignup } from "./site-test-sea-signup";
import { siteTestSquadRetirement } from "./site-test-squad-retirement";
import { issueSquadWalletSession, readSquadSignupBinding, squadWalletCookie } from "./test-squad-wallet-session";
import { squadRunFromClaims } from "./test-squad-scheduled-run";
import { readSessionToken, signSessionToken } from "./session";
import { sessionCookieName } from "./cookies";
import { buildSiweMessage } from "./siwe";
import { mintSquadForumId } from "../squad-forum-mint";
import { enrollFreshTestSeaUser, squadRegistrationReceipt, testSquadWalletMessage } from "../../scripts/nightly-squad-owner-setup";
import { stringToHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const origin = "https://test.s3r.ch";
const tenant = "a5ed86d0-cb50-4404-a5ac-410aab086a82";
const scope = "forum-test";
const secret = "unit-test-wallet-session-secret-value";
const env = withSecretFiles({
  S3RCH_SESSION_SIGNING_KEY: secret,
  S3RCH_AUTHORITY_BACKEND: "acl",
  S3RCH_STATEMENT_SOURCE_ORIGIN: "https://acl.test.example",
  S3RCH_STATEMENT_SOURCE_TENANT_ID: tenant,
  S3RCH_STATEMENT_SOURCE_SCOPE: scope,
  S3RCH_SERVICE_CREDENTIAL: "fixture-server-only",
  S3RCH_SQUAD_ROSTER_CREDENTIAL: "different-roster-key",
});

test("signs native genesis and the ACL proof over the exact TEST tenant, scope and wallet", async () => {
  const pair = await createSeaPair();
  const wallet = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  const at = 1700000000;
  const proof = signTestSeaSignup(pair, { tenant, scope, wallet }, at);
  const checked = verifyGenesisEpubRequest(proof.genesis, proof.principal, at, { clockSkewSeconds: 0,
    allowedDomains: [], allowedUris: [], allowedChainIds: [] });
  assert.ok(checked.ok);
  const id = linkId(proof.genesis);
  assert.ok(id.ok);
  const forWallet = (address: string) => {
    const bytes = lengthPrefixed(["acl-service-history-enrollment-v1",
      `s3rch-test-signup-v1:${origin}:${tenant}:${scope}:${address}`, pair.pub, proof.nonce,
      String(proof.expiresAt), id.value]);
    assert.ok(bytes.ok);
    return verifyKeySignature(proof.principal, proof.signature, bytes.value);
  };
  assert.ok(forWallet(wallet).ok);
  assert.equal(forWallet(privateKeyToAccount(generatePrivateKey()).address.toLowerCase()).ok, false);
  assert.deepEqual(signTestSeaSignup(pair, { tenant, scope, wallet }, at + 1, at).genesis, proof.genesis);
  assert.equal(JSON.stringify(proof).includes(pair.priv), false);
});

test("broker uses the verified wallet cookie and keeps deployment credentials server-side", async () => {
  const wallet = privateKeyToAccount(generatePrivateKey()).address;
  const cookie = `${sessionCookieName(true)}=${await signSessionToken({ address: wallet, chainId: sepolia.id }, secret)}`;
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return Response.json({ created: true });
  };
  const request = (method: "GET" | "POST", options?: { host?: string; origin?: string; cookie?: string; body?: object }) =>
    new Request((options?.host ?? origin) + "/api/identity/sea-signup", { method,
      headers: { Origin: options?.origin ?? origin, Cookie: options?.cookie ?? cookie, "Content-Type": "application/json" },
      ...(method === "POST" ? { body: JSON.stringify(options?.body ?? {}) } : {}) });
  assert.equal((await siteTestSeaSignup(request("GET", { host: "https://s3r.ch" }), env, fetcher)).status, 404);
  assert.equal((await siteTestSeaSignup(request("GET", { cookie: "" }), env, fetcher)).status, 401);
  assert.equal((await siteTestSeaSignup(request("POST", { origin: "https://s3r.ch" }), env, fetcher)).status, 403);
  const context = await siteTestSeaSignup(request("GET"), env, fetcher);
  assert.deepEqual(await context.json(), { tenant, scope, wallet: wallet.toLowerCase() });
  const proof = signTestSeaSignup(await createSeaPair(), { tenant, scope, wallet: wallet.toLowerCase() },
    Math.floor(Date.now() / 1000));
  assert.equal((await siteTestSeaSignup(request("POST", { body: { ...proof, wallet } }), env, fetcher)).status, 400);
  assert.equal(calls.length, 0);
  const response = await siteTestSeaSignup(request("POST", { body: proof }), env, fetcher);
  assert.deepEqual(await response.json(), { created: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://acl.test.example/api/v1/acl/sociacl/statements/${scope}/test-signup`);
  assert.equal(new Headers(calls[0].init?.headers).get("x-api-key"), env.S3RCH_SERVICE_CREDENTIAL);
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { ...proof, wallet: wallet.toLowerCase() });
});

test("disposable signup uses a wallet proof bound to the exact fixture and role", async () => {
  const address = privateKeyToAccount(generatePrivateKey()).address;
  const fixture = `${Math.floor(Date.now() / 1000) + 300}.${"a".repeat(64)}`;
  const headers = { Origin: origin, [TEST_SQUAD_FIXTURE]: fixture, [TEST_SQUAD_ROLE]: "owner" };
  const request = new Request(origin + "/api/identity/verify", { method: "PUT", headers });
  const binding = readSquadSignupBinding(request);
  assert.ok(binding);
  const token = await issueSquadWalletSession(request, binding, address, sepolia.id, secret);
  assert.ok(token);
  await assert.rejects(readSessionToken(token, secret));
  const native = new Request(origin + "/api/identity/sea-signup", {
    headers: { ...headers, Cookie: `${squadWalletCookie}=${token}` },
  });
  const context = await siteTestSeaSignup(native, env);
  assert.deepEqual(await context.json(), { tenant, scope, wallet: address.toLowerCase(), fixture: binding });
  const differentHeaders = new Headers(native.headers);
  differentHeaders.set(TEST_SQUAD_ROLE, "agent");
  const differentRole = new Request(native, { headers: differentHeaders });
  assert.equal((await siteTestSeaSignup(differentRole, env)).status, 401);
  assert.equal(await issueSquadWalletSession(request, binding, address, 1, secret), null);
});

test("successor signup forwards the signed role bound to the reservation and wallet session", async () => {
  const wallet = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  const at = Math.floor(Date.now() / 1000);
  const capability = (at + 300) + "." + "b".repeat(64);
  const headers = { Origin: origin, [TEST_SQUAD_FIXTURE]: capability, [TEST_SQUAD_ROLE]: "successor-agent" };
  const request = new Request(origin + "/api/identity/verify", { method: "PUT", headers });
  const binding = readSquadSignupBinding(request);
  assert.equal(binding?.role, "successor-agent");
  assert.ok(binding);
  const cookie = await issueSquadWalletSession(request, binding, wallet, sepolia.id, secret);
  assert.ok(cookie);
  const signup = (method: "GET" | "POST", role: string, body?: object) => new Request(origin + "/api/identity/sea-signup", {
    method, headers: { ...headers, [TEST_SQUAD_ROLE]: role, Cookie: squadWalletCookie + "=" + cookie,
      "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });

  const response = await siteTestSeaSignup(signup("GET", "successor-agent"), env);
  assert.equal(response.status, 200);
  const context = parseTestSignupScope(await response.json());
  assert.deepEqual(context, { tenant, scope, wallet, fixture: binding });
  assert.ok(context);
  const proof = signTestSeaSignup(await createSeaPair(), context, at);
  const id = linkId(proof.genesis);
  assert.ok(id.ok);
  const validRole = (role: string) => {
    const authority = `s3rch-test-signup-v1:${origin}:${tenant}:${scope}:${wallet}:squad:${binding.id}:${role}:${binding.until}`;
    const bytes = lengthPrefixed(["acl-service-history-enrollment-v1", authority, proof.principal, proof.nonce,
      String(proof.expiresAt), id.value]);
    assert.ok(bytes.ok);
    return verifyKeySignature(proof.principal, proof.signature, bytes.value).ok;
  };
  assert.equal(validRole("successor-agent"), true);
  assert.equal(validRole("agent"), false);

  const calls: object[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(String(url), `https://acl.test.example/api/v1/acl/sociacl/statements/${scope}/test-signup`);
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({ created: true });
  };
  assert.equal((await siteTestSeaSignup(signup("POST", "agent", proof), env, fetcher)).status, 401);
  assert.equal((await siteTestSeaSignup(signup("POST", "extra-agent", proof), env, fetcher)).status, 403);
  assert.equal(parseTestSignupScope({ ...context, fixture: { ...binding, role: "extra-agent" } }), null);
  assert.equal(calls.length, 0);
  const created = await siteTestSeaSignup(signup("POST", "successor-agent", proof), env, fetcher);
  assert.deepEqual(await created.json(), { created: true });
  assert.deepEqual(calls, [{ ...proof, wallet, fixture: binding }]);
  const unavailable = await siteTestSeaSignup(signup("POST", "successor-agent", proof), env,
    async () => Response.json({ detail: "private upstream diagnostic" }, { status: 403 }));
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("x-s3rch-signup-upstream"), "403");
  assert.deepEqual(await unavailable.json(), { error: "signup-unavailable" });
  const disconnected = await siteTestSeaSignup(signup("POST", "successor-agent", proof), env,
    async () => { throw Error("private connection diagnostic"); });
  assert.equal(disconnected.headers.get("x-s3rch-signup-upstream"), "no-response");

  let signupAttempts = 0;
  const recovered = await siteTestSeaSignup(signup("POST", "successor-agent", proof), env, async () => {
    signupAttempts++;
    throw Error("private connection diagnostic");
  });
  assert.equal(signupAttempts, 2);
  assert.equal(recovered.status, 503);
  assert.equal(recovered.headers.get("x-s3rch-signup-upstream"), "no-response");
  signupAttempts = 0;
  const retried = await siteTestSeaSignup(signup("POST", "successor-agent", proof), env, async () => {
    signupAttempts++;
    if (signupAttempts === 1) throw Error("private connection diagnostic");
    return Response.json({ created: true });
  });
  assert.equal(signupAttempts, 2);
  assert.deepEqual(await retried.json(), { created: true });
});

test("controller waits to retire the exact pending Squad fixture and recovers its predecessor", async () => {
  const scopeEnv = { ...env, S3RCH_IDENTITY_REPLAY_ORIGIN: "https://storage.test.example", S3RCH_IDENTITY_REPLAY_TENANT_ID: tenant };
  const request = (site = origin, action = "recover") => new Request(site + "/api/identity/sea-signup", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
  });
  const authenticate = async () => "1234";
  const calls: string[] = [];
  const owner = (await createSeaPair()).pub;
  const forum = mintSquadForumId(owner);
  const revision = '"' + "a".repeat(64) + '"';
  let projectRemovals = 0;
  let retiring = false;
  const transport: typeof fetch = async (url, init) => {
    if (String(url).startsWith("https://storage.test.example/")) {
      if (/\/records\/cache\/sqproj-[a-f0-9]{64}$/.test(String(url))) {
        if (init?.method === "DELETE") {
          assert.equal(new Headers(init.headers).get("If-Match"), revision);
          projectRemovals++;
          return new Response(null, { status: 204 });
        }
        if (!projectRemovals) return Response.json({
          version: 1, tenant, forum, cursor: 0, nodes: [], tasks: [], ledger: [],
        }, { headers: { ETag: revision } });
      }
      return new Response(null, { status: 404 });
    }
    const body = JSON.parse(String(init?.body));
    calls.push(body.action);
    if (body.action === "pending") return Response.json({ pending: { id: "a".repeat(64), until: 1890000000, run: "1234" } });
    assert.match(body.id, /^[a-f0-9]{64}$/);
    if (body.action === "retire" && !retiring) { retiring = true; return Response.json({ state: "settling" }); }
    if (body.action === "retire") return Response.json({ state: "retiring", owner, forums: [forum] });
    if (body.action === "reserve") return Response.json({ reserved: true });
    return Response.json({ state: "closed" });
  };
  assert.equal((await siteTestSquadRetirement(request("https://s3r.ch"), scopeEnv, transport, authenticate)).status, 404);
  assert.equal((await siteTestSquadRetirement(request(), scopeEnv, transport, async () => null)).status, 403);
  assert.equal((await siteTestSquadRetirement(request(), scopeEnv, transport, authenticate)).status, 202);
  assert.deepEqual(await (await siteTestSquadRetirement(request(), scopeEnv, transport, authenticate)).json(), { state: "closed" });
  const prepared = await siteTestSquadRetirement(request(origin, "prepare"), scopeEnv, transport, async () => "9876");
  const result = await prepared.json();
  assert.equal(result.state, "reserved");
  assert.match(result.capability, /^\d{10}\.[a-f0-9]{64}$/);
  assert.deepEqual(calls, ["pending", "retire", "pending", "retire", "finish", "pending", "retire", "finish", "reserve"]);
  assert.equal(projectRemovals, 1);
});

test("only the first scheduled Infra batch is a Squad controller", () => {
  const native = {
    repository: "FyberLabs/infra", repository_id: "1170063982", sub: "repo:FyberLabs/infra:ref:refs/heads/main",
    ref: "refs/heads/main", event_name: "schedule", run_attempt: "1",
    workflow_ref: "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main",
    job_workflow_ref: "FyberLabs/infra/.github/workflows/nightly-batch.yml@refs/heads/main", run_id: "123",
  };
  assert.equal(squadRunFromClaims(native), "123");
  const revision = "a".repeat(40);
  const batch = "FyberLabs/infra/.github/workflows/nightly-batch.yml";
  const relative = { ...native, sha: revision, workflow_sha: revision, job_workflow_sha: revision,
    job_workflow_ref: batch + "@" + revision };
  assert.equal(squadRunFromClaims(relative), "123");
  const dispatched = { ...relative, event_name: "workflow_dispatch", actor_id: "358567353" };
  assert.equal(squadRunFromClaims(dispatched), "123");
  for (const invalid of [
    { actor_id: "1" }, { actor_id: undefined }, { actor_id: 358567353 }, { event_name: "push" },
    { run_attempt: "2" }, { ref: "refs/heads/other" }, { repository_id: "1" },
    { workflow_ref: native.job_workflow_ref }, { job_workflow_sha: "b".repeat(40) },
  ]) assert.equal(squadRunFromClaims({ ...dispatched, ...invalid }), null);
  for (const invalid of [
    { workflow_sha: "b".repeat(40) }, { job_workflow_sha: "b".repeat(40) }, { job_workflow_sha: undefined },
    { job_workflow_ref: batch + "@" + "b".repeat(40) },
    { job_workflow_ref: native.workflow_ref.split("@")[0] + "@" + revision }, { event_name: "workflow_dispatch" },
  ]) assert.equal(squadRunFromClaims({ ...relative, ...invalid }), null);
  for (const invalid of [{ event_name: "workflow_dispatch" }, { run_attempt: "2" },
    { repository_id: "1" }, { job_workflow_ref: native.workflow_ref }, { sub: "repo:other:ref:refs/heads/main" }]) {
    assert.equal(squadRunFromClaims({ ...native, ...invalid }), null);
  }
});

test("the scheduled wallet accepts TEST login and link proofs only", async () => {
  const address = privateKeyToAccount(generatePrivateKey()).address;
  const siwe = { domain: "test.s3r.ch", uri: origin, address, chainId: sepolia.id, nonce: "signup123456" };
  const login = buildSiweMessage(siwe);
  const link = buildMeshLinkStatement({ ...siwe, seaPub: (await createSeaPair()).pub });
  assert.equal(testSquadWalletMessage(stringToHex(login), address), login);
  assert.equal(testSquadWalletMessage(stringToHex(link), address), link);
  assert.throws(() => testSquadWalletMessage(stringToHex(buildSiweMessage({
    ...siwe, domain: "s3r.ch", uri: "https://s3r.ch",
  })), address));
  assert.throws(() => testSquadWalletMessage(stringToHex("sign this arbitrary action"), address));
});

test("only the device fixture signs its exact TEST pairing challenge", async () => {
  const address = privateKeyToAccount(generatePrivateKey()).address;
  const { pub } = await createSeaPair();
  const message = [
    "Authorize SEA device transfer", "Protocol: s3r.ch-device-transfer-wallet-v1",
    "Site: " + origin, "Destination: " + origin, "Application: s3r.ch",
    "Tenant: " + tenant, "Audience: transfer", "Principal: " + pub, "Wallet: " + address,
    "Role: receiver", "Pairing session: " + "s".repeat(43), "Pairing transcript: " + "t".repeat(43),
    "Browser challenge: " + "n".repeat(43), "Issued at: 1700000000", "Expires at: 1700000120",
  ].join("\n");
  assert.equal(testSquadWalletMessage(stringToHex(message), address, true), message);
  assert.throws(() => testSquadWalletMessage(stringToHex(message), address));
  assert.throws(() => testSquadWalletMessage(stringToHex(message.replace("Destination: " + origin, "Destination: https://s3r.ch")), address, true));
  assert.throws(() => testSquadWalletMessage(stringToHex(message.replace("Role: receiver", "Role: sender")), address, true));
});

test("device fixture signup requires native nightly and confirms fresh owner identity", async t => {
  for (const [key, value] of Object.entries({
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "schedule",
    NIGHTLY_SUITE: "s3rch-device-transfer",
    GITHUB_WORKFLOW_REF: "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main",
  })) {
    const original = fixtureEnvironment[key];
    fixtureEnvironment[key] = value;
    t.after(() => {
      if (original === undefined) delete fixtureEnvironment[key];
      else fixtureEnvironment[key] = original;
    });
  }
  const control = {
    click: async () => {},
    check: async () => {},
    waitFor: async () => {},
    getByRole: () => control,
    getByTestId: () => control,
    getByText: () => control,
  };
  const principal = (await createSeaPair()).pub;
  const reply = { enabled: true, principal, currentKey: principal, expiresAt: Date.now() + 30_000 };
  const visit = t.mock.fn(async () => {});
  const sessionStatuses = [503, 200];
  const readSession = t.mock.fn(async () => ({ status: sessionStatuses.shift() ?? 200, body: reply }));
  const page = {
    setDefaultTimeout() {},
    exposeBinding: async () => {},
    addInitScript: async () => {},
    goto: visit,
    url: () => origin + "/",
    waitForResponse: async (predicate: (value: unknown) => boolean) => {
      const response = { url: () => origin + "/api/identity/verify",
        request: () => ({ method: () => "POST" }), ok: () => true };
      assert.ok(predicate(response));
      return response;
    },
    locator: () => control,
    evaluate: readSession,
  } as unknown as Parameters<typeof enrollFreshTestSeaUser>[0];

  const caller = process.env.GITHUB_WORKFLOW_REF;
  process.env.GITHUB_WORKFLOW_REF = "FyberLabs/infra/.github/workflows/nightly-batch.yml@refs/heads/main";
  await assert.rejects(enrollFreshTestSeaUser(page, "s3rch-device-transfer"), /Scheduled TEST signup/);
  assert.equal(visit.mock.callCount(), 0);
  process.env.GITHUB_WORKFLOW_REF = caller;

  const stages: string[] = [];
  assert.equal(await enrollFreshTestSeaUser(page, "s3rch-device-transfer", undefined, stage => stages.push(stage)), principal);
  assert.deepEqual(stages, ["wallet-install", "landing-page", "wallet-connect", "wallet-connect-ready", "wallet-sign", "wallet-age-confirmation",
    "wallet-verify", "sea-register", "sea-activate", "sea-session"]);
  assert.deepEqual(visit.mock.calls[0].arguments, [origin + "/", { waitUntil: "domcontentloaded" }]);
  assert.equal(readSession.mock.callCount(), 2);

  sessionStatuses.push(403);
  await assert.rejects(enrollFreshTestSeaUser(page, "s3rch-device-transfer", undefined, stage => stages.push(stage)),
    /TEST identity session unavailable/);
  assert.equal(stages.at(-1), "sea-session-http-403");
  assert.equal(readSession.mock.callCount(), 3);
  reply.currentKey = (await createSeaPair()).pub;
  await assert.rejects(enrollFreshTestSeaUser(page, "s3rch-device-transfer"), /Fresh TEST identity required/);
});

test("Squad registration records bounded phase and HTTP status while preserving the fixture boundary", async () => {
  const fixture = "1796800000." + "a".repeat(64);
  const wallet = "0x" + "b".repeat(40);
  const body = { scope, tenant, wallet, fixture: { ...testSquadFixtureToken(fixture), role: "owner" } };
  const reply = (status: number, value: unknown = body) => ({
    ok: () => status >= 200 && status < 300, status: () => status, json: async () => value,
  });
  assert.deepEqual(await squadRegistrationReceipt("GET", reply(200), tenant, fixture),
    { forward: true, stage: "sea-register-local-proof" });
  assert.deepEqual(await squadRegistrationReceipt("GET", reply(503), tenant, fixture),
    { forward: false, stage: "sea-register-scope-http-503" });
  assert.deepEqual(await squadRegistrationReceipt("GET", reply(200, {}), tenant, fixture),
    { forward: false, stage: "sea-register-scope-mismatch" });
  assert.deepEqual(await squadRegistrationReceipt("POST", reply(409), tenant, fixture),
    { forward: true, stage: "sea-register-submit-http-409" });
  assert.deepEqual(await squadRegistrationReceipt("POST", {
    ...reply(503), headers: () => ({ "x-s3rch-signup-upstream": "403" }),
  }, tenant, fixture), { forward: true, stage: "sea-register-submit-http-503-acl-403" });
  assert.deepEqual(await squadRegistrationReceipt("POST", {
    ...reply(503), headers: () => ({ "x-s3rch-signup-upstream": "unexpected-text" }),
  }, tenant, fixture), { forward: true, stage: "sea-register-submit-http-503" });
  assert.deepEqual(await squadRegistrationReceipt("POST", reply(200), tenant, fixture),
    { forward: true, stage: "sea-register-confirm" });
});
