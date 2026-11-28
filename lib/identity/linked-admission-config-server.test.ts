// Protected configuration and native signed-history contracts run in CI only.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, chmod, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuredLinkedAdmission } from "./linked-admission-config-server";
import { ownerAccount } from "./fixtures/owner-credential";
import { linkedCredentialFixture } from "../../scripts/fixtures/linked-session";
const canonical = (v:unknown):string => Array.isArray(v)?`[${v.map(canonical).join(",")}]`:
  v!==null&&typeof v==="object"?`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical((v as Record<string,unknown>)[k])}`).join(",")}}`:JSON.stringify(v);
test("absent protected configuration stays off without IO",async()=>{
  assert.equal(await configuredLinkedAdmission("https://s3r.ch",{},async()=>{throw Error("unexpected IO");}),undefined);
  await assert.rejects(configuredLinkedAdmission("https://s3r.ch",{S3RCH_LINKED_IDENTITY_CONFIG_FILE:"relative"}));
});
test("protected source config refuses deployment keys and pinned issuers",async()=>{
  const h=await linkedCredentialFixture("oidc"),directory=await mkdtemp(join(tmpdir(),"linked-config-")),path=join(directory,"identity.json");
  const {credential, link, principal}=h, now=200;
  if(credential.kind!=="oidc") throw Error("Expected OIDC");
  const source={origin:"https://acl.example",tenant:credential.tenant,source:"01234567-89ab-cdef-0123-456789abcdee"};
  const config={version:2,origin:"https://s3r.ch",source,walletChainIds:[],oidc:[]};
  const history={completeThrough:now,accounts:[ownerAccount(101)],links:[link]};
  const fetcher:typeof fetch=async()=>Response.json({version:2,tenant:source.tenant,source:source.source,authorityDigest:"a".repeat(64),
    snapshot:{completeThrough:now,credential,links:[link],revocations:[],history}});
  const env={S3RCH_LINKED_IDENTITY_CONFIG_FILE:path,S3RCH_SERVICE_CREDENTIAL:"private-unit-key"};
  try {
    await writeFile(path,canonical(config)+"\n",{mode:0o600});
    const admission=await configuredLinkedAdmission(config.origin,env,fetcher,()=>now);
    assert.equal((await admission!.resolve(credential,now))?.key,principal);
    await assert.rejects(configuredLinkedAdmission(config.origin,{S3RCH_LINKED_IDENTITY_CONFIG_FILE:path}), /service credential/);
    await assert.rejects(configuredLinkedAdmission("https://foreign.example",env));
    await chmod(path,0o644);await assert.rejects(configuredLinkedAdmission(config.origin,env));
    await chmod(path,0o600);
    const alias=join(directory,"alias");await symlink(path,alias);
    await assert.rejects(configuredLinkedAdmission(config.origin,{...env,S3RCH_LINKED_IDENTITY_CONFIG_FILE:alias}));
    for(const raw of [JSON.stringify(config),canonical({...config,version:1})+"\n",
      canonical({...config,trust:{jwks:{keys:[]},pinnedIss:[credential.iss],policy:{}}})+"\n",
      canonical({...config,source:{...source,apiKey:"retired-per-hop-key"}})+"\n",
      "x".repeat(65537),'{"version":2,"version":2}\n']) {
      await writeFile(path,raw);await assert.rejects(configuredLinkedAdmission(config.origin,env));
    }
  } finally {await rm(directory,{recursive:true,force:true});}
});
