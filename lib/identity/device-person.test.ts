import { withSecretFiles } from "../../scripts/secret-file-fixtures";
import { forumRotationTestPub } from "./forum-rotation-test-helpers";
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {generateKeyPair,exportJWK,SignJWT,EncryptJWT} from 'jose';
import {deviceConfig} from './device-config';
import {devicePersonOAuth,readDevicePerson} from './device-person';
import {devicePersonCookie,devicePendingCookie} from './device-cookies';
import {deviceServer} from './device-server';
const origin='https://s3r.ch',scope={sourceOrigin:origin,destinationOrigin:origin,application:'s3r.ch',tenant:'11111111-1111-1111-1111-111111111111',audience:'device'},env=withSecretFiles({S3RCH_SESSION_SIGNING_KEY:'x'.repeat(40),S3RCH_OAUTH_ISSUER:'https://issuer.example/realm',S3RCH_DEVICE_TRANSFER_CONFIG:JSON.stringify({v:1,scope,auth:'https://auth.example/auth/sea-device-link/v1/',acl:'https://acl.example/api/v1/acl/sociacl/device-transfer/',provider:'spanopticon'})});
const config=deviceConfig(origin,env)!;
const cookie=(response:Response,name:string)=>response.headers.getSetCookie().find(c=>c.startsWith(name+'=')&&!c.startsWith(name+'=;'))?.split(';')[0]??'';
test('PKCE authorization keeps bearer encrypted and rejects wrong state and changed configuration',async()=>{
 const now=1700000000,started=await devicePersonOAuth(new Request(origin),'authorize',config,origin,env,{now:()=>now}),url=new URL(started.headers.get('location')!);
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.match(url.searchParams.get('scope')!,/acl:identity:transfer/);
 const pending=cookie(started,devicePendingCookie);assert.ok(pending);assert.match(started.headers.getSetCookie().join(' '),/HttpOnly/);
 let calls=0;const {privateKey,publicKey}=await generateKeyPair('ES256');
 const idToken=await new SignJWT({nonce:url.searchParams.get('nonce')}).setProtectedHeader({alg:'ES256'}).setIssuer(config.provider.issuer).setAudience(config.provider.clientId).setSubject('person').setIssuedAt(now).setExpirationTime(now+600).sign(privateKey);
 const fetcher:typeof fetch=async(_url,init)=>{calls++;assert.match(String(init?.body),/code_verifier=/);return Response.json({id_token:idToken,access_token:'normal-person-bearer',token_type:'Bearer'});};
 const callback=(state:string)=>new Request(origin+'/api/identity/device/callback?code=code&state='+state,{headers:{Cookie:pending}});
 const wrong=await devicePersonOAuth(callback('wrong'),'callback',config,origin,env,{now:()=>now,fetch:fetcher,verifyKey:publicKey as any});assert.equal(calls,0);assert.match(wrong.headers.get('location')!,/unavailable/);
 const finished=await devicePersonOAuth(callback(url.searchParams.get('state')!),'callback',config,origin,env,{now:()=>now,fetch:fetcher,verifyKey:publicKey as any});
 const personCookie=cookie(finished,devicePersonCookie);assert.ok(personCookie);assert.equal(personCookie.includes('normal-person-bearer'),false);
 const req=new Request(origin,{headers:{Cookie:personCookie}}),person=await readDevicePerson(req,config,origin,env,now);assert.equal(person?.subject,'person');assert.equal(person?.access,'normal-person-bearer');assert.ok(person?.context);
 assert.equal(await readDevicePerson(req,config,origin,env,now+301),null);
 assert.equal(await readDevicePerson(req,{...config,digest:'changed'},origin,env,now),null);
});
test('BFF confines bearer to owner calls, rejects switched context and strips owner errors',async()=>{
 const now=Math.floor(Date.now()/1000),context='a'.repeat(43),key=createHash('sha256').update('s3r.ch/device-person/v1\0'+env.S3RCH_SESSION_SIGNING_KEY).digest();
 const token=await new EncryptJWT({config:config.digest,access:'person-bearer',sub:'person',context}).setProtectedHeader({alg:'dir',enc:'A256GCM',typ:'s3rch-device-person-v1'}).setIssuer(origin).setAudience(origin).setIssuedAt(now).setExpirationTime(now+300).encrypt(key);
 const req=(body:any,ctx=context)=>new Request(origin+'/api/identity/device/relay',{method:'POST',headers:{Origin:origin,Cookie:devicePersonCookie+'='+token,'X-Device-Context':ctx,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const receiver={session:'a'.repeat(43),action:'offer',scope,payload:{},headers:{'X-Pairing-Role':'receiver','X-Pairing-Capability':'b'.repeat(43)}};
 let calls=0;const fetcher:typeof fetch=async(url,init)=>{calls++;assert.equal(String(url).startsWith(config.auth),true);assert.equal(new Headers(init?.headers).has('Authorization'),false);return Response.json({v:1,result:null});};
 assert.equal((await deviceServer(req(receiver),'relay',env,fetcher)).status,200);
 assert.equal((await deviceServer(req(receiver,'changed'),'relay',env,fetcher)).status,401);assert.equal(calls,1);
 const sender={...receiver,headers:{...receiver.headers,'X-Pairing-Role':'sender'}};
 const refused=await deviceServer(req(sender),'relay',env,async(_url,init)=>{assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer person-bearer');return Response.json({secret:'owner-details'},{status:403});});
 assert.deepEqual(await refused.json(),{error:'unavailable'});assert.equal(refused.status,403);
 const stateBody={scope,identity:{principal:forumRotationTestPub(1),pub:forumRotationTestPub(1),epub:"axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY.T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU",rotationSeq:0}};
 assert.equal((await deviceServer(req(stateBody),'state',env,async(url,init)=>{assert.equal(String(url),config.acl+'state');assert.equal(new Headers(init?.headers).get('X-Tenant-ID'),scope.tenant);assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer person-bearer');return Response.json({ok:true});})).status,200);
 const privateBody={...receiver,payload:{priv:'must-not-forward'}};assert.equal((await deviceServer(req(privateBody),'relay',env,fetcher)).status,503);assert.equal(calls,1);
});

test('admitted native relay forwards only its original grant to Auth TEST',async()=>{
 const {withTerminalRun}=await import('./terminal-run');
 const testOrigin='https://test.s3r.ch',testScope={...scope,sourceOrigin:testOrigin,destinationOrigin:testOrigin};
 const testEnv={...env,S3RCH_DEVICE_TRANSFER_CONFIG:JSON.stringify({v:1,scope:testScope,auth:'https://api.test.hyperme.sh/auth/sea-device-link/v1/',acl:'https://api.test.hyperme.sh/api/v1/acl/sociacl/device-transfer/',provider:'spanopticon'})};
 const cfg=deviceConfig(testOrigin,testEnv)!,now=Math.floor(Date.now()/1000),ctx='a'.repeat(43),grant='b'.repeat(64),binding={run:'original',generation:'c'.repeat(64)};
 const key=createHash('sha256').update('s3r.ch/device-person/v1\0'+env.S3RCH_SESSION_SIGNING_KEY).digest();
 const token=await new EncryptJWT({config:cfg.digest,access:'person-bearer',sub:'person',context:ctx,nightly_run:binding}).setProtectedHeader({alg:'dir',enc:'A256GCM',typ:'s3rch-device-person-v1'}).setIssuer(testOrigin).setAudience(testOrigin).setIssuedAt(now).setExpirationTime(now+300).encrypt(key);
 const value={session:'a'.repeat(43),action:'offer',scope:testScope,payload:{},headers:{'X-Pairing-Role':'receiver','X-Pairing-Capability':'b'.repeat(43)}};
 const request=new Request(testOrigin+'/api/identity/device/relay',{method:'POST',headers:{Origin:testOrigin,Cookie:devicePersonCookie+'='+token+'; __Host-nightly-run-grant='+grant,'X-Device-Context':ctx,'Content-Type':'application/json'},body:JSON.stringify(value)});
 let calls=0;
 const response=await withTerminalRun(request,{async admit(){return {binding,operation:'12345678-1234-1234-1234-123456789abc'};},async active(){return true;},async authorizeToken(){return true;},async complete(){}},()=>deviceServer(request,'relay',testEnv,async(url,init)=>{
  calls++;assert.equal(String(url),cfg.auth+'sessions/'+value.session+'/offer');assert.equal(new Headers(init?.headers).get('X-Nightly-Run-Grant'),grant);assert.equal(new Headers(init?.headers).has('Cookie'),false);return Response.json({v:1,result:null});
 }),r=>r.status===200);
 assert.equal(response.status,200);assert.equal(calls,1);
 const stateRequest=new Request(testOrigin+'/api/identity/device/state',{method:'POST',headers:request.headers,body:JSON.stringify({scope:testScope,identity:{principal:forumRotationTestPub(1),pub:forumRotationTestPub(1),epub:"axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY.T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU",rotationSeq:0}})});
 const stateResponse=await withTerminalRun(stateRequest,{async admit(){return {binding,operation:'12345678-1234-1234-1234-123456789abc'};},async active(){return true;},async authorizeToken(){return true;},async complete(){}},()=>deviceServer(stateRequest,'state',testEnv,async(url,init)=>{
  assert.equal(String(url),cfg.acl+'state');const headers=new Headers(init?.headers);
  assert.equal(headers.get('X-Nightly-Run-Grant'),grant);assert.equal(headers.get('Authorization'),'Bearer person-bearer');assert.equal(headers.get('X-Tenant-ID'),testScope.tenant);assert.equal(headers.has('Cookie'),false);return Response.json({ok:true});
 }),r=>r.status===200);
 assert.equal(stateResponse.status,200);
});
