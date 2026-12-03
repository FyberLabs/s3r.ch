// HTTP, replay and cryptographic contracts: CI only.
import test from "node:test";
import assert from "node:assert/strict";
import { p256 } from "@noble/curves/nist.js";
import { agentDelegationBytes, agentRevocationBytes, parseAgentDelegation, parsePrincipalId, signWithKeyring } from "sociacl-ids";
import { OWNER_CHAIN_GENESIS_PREV_ID, ownerRotateBytes } from "sociacl-ids/owner-chain";
import { setup, f } from "./fixtures/agent-delegation";
import { siteAgentSession, authenticateAgentRequest } from "./site-agent-session-server";
import { signForumRecord } from "../forum-sign";
import { squadAgentNoncePrefix } from "../squad-agent-scope";
import { mintSquadForumId } from "../squad-forum-mint";
import { approveSquadAgent, LOCAL_SQUAD_ARTIFACT_SCOPES, revokeSquadAgent, VISOR_COMPANION_AGENT_SCOPE } from "../squad-agent-enrollment";
const foreignForum = `forum_p_${"a".repeat(128)}_${"1".repeat(32)}`;
const origin="https://s3r.ch";
const request=(action:string,body:unknown,headers:Record<string,string>={})=>new Request(origin+"/api/identity/agent/"+action,
  {method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
async function harness(signedForum = (owner: string) => mintSquadForumId(owner, "1".repeat(32))) {
  const fixture = await setup(owner => squadAgentNoncePrefix(signedForum(owner)) + "a".repeat(32));
  const forum = mintSquadForumId(fixture.ownerPair.pub, "1".repeat(32));
  const otherForum = mintSquadForumId(fixture.ownerPair.pub, "2".repeat(32));
  const used = new Set<string>();
  let reads = 0;
  const env:Record<string,string|undefined>={S3RCH_SESSION_SIGNING_KEY:"s".repeat(32),S3RCH_SERVICE_CREDENTIAL:fixture.sourceConfig.apiKey,
    S3RCH_AUTHORITY_BACKEND: "acl", S3RCH_STATEMENT_SOURCE_ORIGIN: fixture.sourceConfig.origin,
    S3RCH_STATEMENT_SOURCE_TENANT_ID: fixture.sourceConfig.tenant, S3RCH_STATEMENT_SOURCE_SCOPE: "s3rch-forum-agent",
    S3RCH_IDENTITY_REPLAY_BACKEND:"spanopticon",S3RCH_IDENTITY_REPLAY_ORIGIN:"https://gateway.example",
    S3RCH_IDENTITY_REPLAY_TENANT_ID:fixture.sourceConfig.tenant};
  const fetcher:typeof fetch=async(url,options)=>{
    const path=String(url); assert.equal(options?.redirect,"error");
    if(path === "https://acl.example/api/v1/acl/sociacl/delegations/s3rch-forum-agent/snapshot") {
      assert.equal(new Headers(options?.headers).get("X-Tenant-ID"), fixture.sourceConfig.tenant);
      assert.equal(new Headers(options?.headers).get("X-Api-Key"), fixture.sourceConfig.apiKey);
      reads++; return Response.json(fixture.document);
    }
    assert.ok(path.startsWith("https://gateway.example/api/v1/storage/replays/"));
    if(used.has(path)) return new Response(null,{status:409});
    used.add(path);return new Response(null,{status:204});
  };
  const call=(action:string,body:object,headers:Record<string,string>={})=>siteAgentSession(request(action,{forum,...body},headers),action,env,fetcher,()=>f.now);
  return {...fixture,env,forum,otherForum,fetcher,call,reads:()=>reads};
}
test("without owner-signed delegation the agent session is rejected", async () => {
  const h = await harness();
  assert.equal((await h.call("challenge", { delegationId: "b".repeat(64), scopes: ["forum:read"] })).status, 403);
  const row = h.document.snapshot.rows[0];
  h.document.snapshot.rows[0] = { ...row, record: { ...(row.record as object), sig: "forged" } };
  assert.equal((await h.call("challenge", { delegationId: h.id, scopes: ["forum:read"] })).status, 403);
});

test("with a valid owner-signed delegation the agent session is accepted", async () => {
  const h = await harness();
  const grant = { delegationId: h.id, scopes: ["forum:read"] };
  assert.equal((await h.call("challenge", { ...grant, forum: undefined })).status, 400);
  assert.equal((await h.call("challenge", { ...grant, forum: h.otherForum })).status, 403);
  assert.equal((await h.call("challenge", grant)).status, 200);
});

test("a rotated owner can issue and cancel an agent grant for the bound forum", async () => {
  const h = await harness();
  const key = Buffer.alloc(32);
  key[31] = 111;
  const point = p256.getPublicKey(key, false);
  const next = parsePrincipalId(Buffer.from(point.slice(1, 33)).toString("base64url") + "." +
    Buffer.from(point.slice(33)).toString("base64url"));
  const owner = parsePrincipalId(h.ownerPair.pub);
  assert.ok(next.ok && owner.ok);
  const rotation = { v: 1 as const, kind: "owner-rotate" as const, principal: owner.value,
    seq: 1, prevKey: owner.value, nextKey: next.value, prevId: OWNER_CHAIN_GENESIS_PREV_ID, issuedAt: f.now };
  const sign = (scalar: Uint8Array, scope: typeof owner.value, bytes: Uint8Array) => {
    const result = signWithKeyring(scalar, bytes, scope);
    assert.ok(result.ok);
    return result.value;
  };
  const rotationBytes = ownerRotateBytes(rotation);
  h.document.snapshot.history.accounts[0].rotations = [{
    ...rotation, prevSig: sign(Buffer.from(h.ownerPair.priv, "base64url"), owner.value, rotationBytes),
    nextSig: sign(key, next.value, rotationBytes),
  }];
  const grant = { delegationId: h.id, scopes: ["forum:read"] };
  assert.equal((await h.call("challenge", grant)).status, 403);
  const old = parseAgentDelegation(h.document.snapshot.rows[0].record);
  assert.ok(old.ok);
  const signed = { ...old.value.delegation, sig: sign(key, next.value, agentDelegationBytes(old.value.delegation)) };
  h.document.snapshot.rows[0].record = signed;
  assert.equal((await h.call("challenge", { ...grant, forum: h.otherForum })).status, 403);
  assert.equal((await h.call("challenge", { ...grant, scopes: ["forum:write"] })).status, 403);
  const previousCancellation = { v: 1 as const, principal: owner.value, delegationId: "b".repeat(64), issuedAt: f.now };
  h.document.snapshot.rows.push({ kind: "revocation", record: {
    ...previousCancellation, sig: sign(Buffer.from(h.ownerPair.priv, "base64url"), owner.value,
      agentRevocationBytes(previousCancellation)),
  } });
  const response = await h.call("challenge", grant);
  assert.equal(response.status, 200);
  const { challenge } = await response.json();
  const signature = await signForumRecord(challenge, h.agentPair);
  assert.equal((await h.call("exchange", { challenge, signature })).status, 200);
  const revoke = { v: 1 as const, principal: owner.value, delegationId: h.id, issuedAt: f.now };
  h.document.snapshot.rows.push({ kind: "revocation",
    record: { ...revoke, sig: sign(key, next.value, agentRevocationBytes(revoke)) } });
  assert.equal((await h.call("challenge", grant)).status, 403);
});

test("a matching nonce from a different forum owner is refused", async () => {
  const h = await harness(() => foreignForum);
  assert.equal((await h.call("challenge", {
    forum: foreignForum, delegationId: h.id, scopes: ["forum:read"],
  })).status, 403);
});
test("native agent challenge exchanges once and every bearer use rechecks cancellation",async()=>{
  const h=await harness();
  const response=await h.call("challenge",{delegationId:h.id,scopes:["forum:read"]});assert.equal(response.status,200);
  assert.equal(response.headers.get("set-cookie"),null);
  const {challenge}=await response.json(),signature=await signForumRecord(challenge,h.agentPair);assert.ok(signature);
  assert.equal((await h.call("exchange", { challenge, signature, forum: h.otherForum })).status, 403);
  const exchange=await h.call("exchange",{challenge,signature});assert.equal(exchange.status,200);
  assert.equal(exchange.headers.get("set-cookie"),null);assert.match(exchange.headers.get("cache-control")!,/no-store/);
  const {token}=await exchange.json();
  assert.equal((await h.call("exchange",{challenge,signature})).status,403);
  const req=new Request(origin+"/api/rooms",{headers:{Authorization:"Bearer "+token}});
  assert.ok(await authenticateAgentRequest(req,["forum:read"],h.env,h.fetcher,()=>f.now));
  assert.ok(await authenticateAgentRequest(req,["forum:read"],h.env,h.fetcher,()=>f.now,squadAgentNoncePrefix(h.forum)));
  assert.equal(await authenticateAgentRequest(req,["forum:read"],h.env,h.fetcher,()=>f.now,squadAgentNoncePrefix(h.otherForum)),null);
  assert.equal(await authenticateAgentRequest(req,["forum:write"],h.env,h.fetcher,()=>f.now),null);
  const before=h.reads();h.document.snapshot.rows.push({kind:"revocation",record:h.revocation});
  assert.equal(await authenticateAgentRequest(req,["forum:read"],h.env,h.fetcher,()=>f.now),null);assert.ok(h.reads()>before);
});
test("disabled or cross-tenant configuration never calls providers",async()=>{
  const h=await harness();let calls=0;const fetcher:typeof fetch=async()=>{calls++;throw Error("unexpected");};
  for(const env of [{},{S3RCH_SERVICE_CREDENTIAL:"private-replay-key"},{...h.env,S3RCH_IDENTITY_REPLAY_TENANT_ID:"01234567-89ab-cdef-0123-456789abcdee"},
    {...h.env,S3RCH_IDENTITY_REPLAY_BACKEND:undefined},{...h.env,S3RCH_SESSION_SIGNING_KEY:undefined}])
    assert.equal((await siteAgentSession(request("challenge",{forum:h.forum,delegationId:h.id,scopes:["forum:read"]}),"challenge",env,fetcher,()=>f.now)).status,503);
  assert.equal(calls,0);
});
test("cross-origin, malformed, oversized and unsupported requests deny",async()=>{
  const h=await harness();
  assert.equal((await h.call("other",{})).status,404);
  assert.equal((await h.call("challenge",{}, {Origin:"https://foreign.example"})).status,503);
  assert.equal((await h.call("challenge",{delegationId:h.id,scopes:["forum:read"],history:{}})).status,400);
  assert.equal((await h.call("exchange",{challenge:1,signature:"bad"})).status,400);
  assert.equal((await h.call("exchange",{challenge:"x".repeat(50000),signature:"bad"})).status,503);
  assert.equal((await h.call("exchange",{challenge:"bad",signature:"bad"})).status,403);
  assert.equal((await h.call("challenge",{}, {"Content-Encoding":"gzip"})).status,503);
  assert.equal(await authenticateAgentRequest(new Request(origin),["forum:read"],h.env,h.fetcher,()=>f.now),null);
  assert.equal(h.reads(),0);
});

test("owner opt-in issues a revocable nest-only bearer for the named forum", async () => {
  const h = await harness();
  const scopes = [VISOR_COMPANION_AGENT_SCOPE];
  assert.equal((await h.call("challenge", { delegationId: h.id, scopes })).status, 403);

  const state = { owner: h.ownerPair.pub, evaluatedAt: f.now, noncePrefix: squadAgentNoncePrefix(h.forum), grants: [] };
  const grant = approveSquadAgent(h.ownerPair, state, origin, h.agentPair.pub, true);
  const parsed = parseAgentDelegation(grant);
  assert.ok(parsed.ok);
  const delegationId = parsed.value.id;
  h.document.snapshot.rows.push({ kind: "delegation", record: grant });
  assert.equal((await h.call("challenge", { delegationId, scopes, forum: h.otherForum })).status, 403);
  const issued = await h.call("challenge", { delegationId, scopes });
  assert.equal(issued.status, 200);
  const { challenge } = await issued.json();
  const signature = await signForumRecord(challenge, h.agentPair);
  const exchanged = await h.call("exchange", { challenge, signature });
  assert.equal(exchanged.status, 200);
  const { token } = await exchanged.json();
  const req = new Request(origin + "/api/squad/" + h.forum + "/visor-companion", {
    headers: { Authorization: "Bearer " + token },
  });
  const authenticate = (scopes: string[], forum: string) =>
    authenticateAgentRequest(req, scopes, h.env, h.fetcher, () => f.now, squadAgentNoncePrefix(forum));
  assert.ok(await authenticate(scopes, h.forum));
  assert.equal(await authenticate(scopes, h.otherForum), null);
  assert.equal(await authenticate(["forum:read"], h.forum), null);
  const revocation = revokeSquadAgent(h.ownerPair, {
    ...state, grants: [{ id: delegationId, agent: h.agentPair.pub, expiresAt: grant.expiresAt, status: "active" }],
  }, delegationId);
  h.document.snapshot.rows.push({ kind: "revocation", record: revocation });
  assert.equal(await authenticate(scopes, h.forum), null);
});

test("only a current owner-signed artifact grant issues a publishing bearer", async () => {
  const h = await harness();
  const scopes = [...LOCAL_SQUAD_ARTIFACT_SCOPES];
  assert.equal((await h.call("challenge", { delegationId: h.id, scopes })).status, 403);

  const state = { owner: h.ownerPair.pub, evaluatedAt: f.now, noncePrefix: squadAgentNoncePrefix(h.forum), grants: [] };
  const grant = approveSquadAgent(h.ownerPair, state, origin, h.agentPair.pub, false, true);
  const parsed = parseAgentDelegation(grant);
  assert.ok(parsed.ok);
  const delegationId = parsed.value.id;
  h.document.snapshot.rows.push({ kind: "delegation", record: grant });
  assert.equal((await h.call("challenge", { delegationId, scopes, forum: h.otherForum })).status, 403);
  const issued = await h.call("challenge", { delegationId, scopes });
  assert.equal(issued.status, 200);
  const { challenge } = await issued.json();
  const signature = await signForumRecord(challenge, h.agentPair);
  const exchanged = await h.call("exchange", { challenge, signature });
  assert.equal(exchanged.status, 200);
  const { token } = await exchanged.json();
  const req = new Request(origin + "/api/squad/" + h.forum + "/project", {
    headers: { Authorization: "Bearer " + token },
  });
  const authenticate = () =>
    authenticateAgentRequest(req, scopes, h.env, h.fetcher, () => f.now, squadAgentNoncePrefix(h.forum));
  assert.ok(await authenticate());
  const revoke = revokeSquadAgent(h.ownerPair, {
    ...state, grants: [{ id: delegationId, agent: h.agentPair.pub, expiresAt: grant.expiresAt, status: "active" }],
  }, delegationId);
  h.document.snapshot.rows.push({ kind: "revocation", record: revoke });
  assert.equal(await authenticate(), null);
});
