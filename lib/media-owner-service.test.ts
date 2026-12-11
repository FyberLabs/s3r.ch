// HTTP contracts: CI only.
import test from "node:test";
import assert from "node:assert/strict";
import { createMediaOwnerService } from "./media-owner-service";
const principal="qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
const object="media_p_aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f_11111111111111111111111111111111";
const config={origin:"https://gateway.example",tenant:"11111111-1111-4111-8111-111111111111",readers:[{principal,apiKey:"owner-key"}]};
const view={at:100,fence:"a".repeat(64),snapshot:{entries:[]},objectVersion:0,owner:principal,bindings:{}};
const mutation={object,at:100,fence:view.fence,operation:"grant",payload:{proof:"signed"}};
const publication={object,at:100,fence:view.fence,metadata:{digest:"b".repeat(64)},wrapBase64:"e30="};
const request=(body:unknown={object},headers:Record<string,string>={})=>new Request("https://s3r.ch/api/media/owner/view",{
  method:"POST",headers:{origin:"https://s3r.ch","content-type":"application/json",...headers},body:JSON.stringify(body)});
const service=(fetcher:typeof fetch=async()=>Response.json(view),resolve=async()=>principal)=>
  createMediaOwnerService(config,"https://s3r.ch",resolve,fetcher,()=>100);
test("fixed owner credential and bounded action preserve exact signed payload",async()=>{
  for(const [action,body,result] of [["view",{object},view],["mutate",mutation,{accepted:true}],
    ["publish-wrap",publication,{digest:"b".repeat(64),record:"b".repeat(64)}]] as const){
    let calls=0,resolves=0;
    const handle=service(async(url,init)=>{calls++;assert.equal(String(url),config.origin+"/api/v1/acl/sociacl/media/owner/"+action);
      assert.deepEqual(JSON.parse(String(init?.body)),body);assert.equal(new Headers(init?.headers).get("x-api-key"),"owner-key");
      assert.equal(new Headers(init?.headers).get("x-tenant-id"),config.tenant);assert.equal(init?.redirect,"error");
      return Response.json(result);},async()=>{resolves++;return principal;});
    const response=await handle(action,request(body));assert.equal(response.status,200);assert.deepEqual(await response.json(),result);
    assert.equal(response.headers.get("cache-control"),"private, no-store");assert.equal(calls,1);assert.equal(resolves,2);
  }
});
test("unknown actions, spoofed owner and malformed bodies never call provider",async()=>{
  let calls=0;const handle=service(async()=>{calls++;return Response.json(view);});
  for(const [action,body] of [["provision",{}],["view",{object,owner:principal}],["view",{object:"invalid"}],
    ["mutate",{...mutation,at:-1}],["mutate",{...mutation,fence:"bad"}],["mutate",{...mutation,operation:"policy"}],
    ["mutate",{...mutation,payload:[]}],["publish-wrap",{...publication,metadata:[]}],
    ["publish-wrap",{...publication,wrapBase64:"!"}]] as const)assert.notEqual((await handle(action,request(body))).status,200);
  const badHeaders: Record<string,string>[] = [{origin:"https://evil.example"},{"content-encoding":"gzip"},{"content-type":"text/plain"}];
  for(const headers of badHeaders)
    assert.notEqual((await handle("view",request({object},headers))).status,200);
  assert.equal((await handle("view",new Request("https://s3r.ch",{method:"GET"}))).status,405);assert.equal(calls,0);
});
test("refused upstream and malformed successes never expose upstream bodies",async()=>{
  for(const response of [new Response("secret",{status:409}),new Response("secret",{status:500}),new Response("secret"),
    Response.json({...view,owner:"attacker"}),Response.json({...view,at:-1}),Response.json({...view,fence:"bad"}),
    Response.json({...view,objectVersion:-1}),Response.json({...view,snapshot:{entries:new Array(65).fill({})}}),
    Response.json({...view,bindings:[]})]){
    const status=response.status;const result=await service(async()=>response)("view",request());
    assert.equal(result.status,status===409?409:403);assert.equal(await result.text(),"");
  }
  assert.equal((await service(async()=>Response.json({accepted:false}))("mutate",request(mutation))).status,403);
  assert.equal((await service(async()=>Response.json({record:"b".repeat(64),digest:"c".repeat(64)}))("publish-wrap",request(publication))).status,403);
  assert.equal((await service(async()=>{throw Error("secret");})("view",request())).status,503);
});
test("session changes and unbound sessions refuse",async()=>{
  let resolves=0;
  assert.equal((await service(undefined,async()=>++resolves===1?principal:"unknown")("view",request())).status,403);
  assert.equal((await service(undefined,async()=>"unknown")("view",request())).status,403);
  assert.throws(()=>createMediaOwnerService(config,"http://s3r.ch",async()=>principal));
});
test("per-owner operations share bounded capacity and release it",async()=>{
  let release!:()=>void;const waiting=new Promise<void>(r=>{release=r;});
  const handle=service(async()=>{await waiting;return Response.json(view);});
  const first=handle("view",request());await new Promise(r=>setImmediate(r));
  assert.equal((await handle("mutate",request(mutation))).status,429);release();assert.equal((await first).status,200);
  assert.equal((await handle("view",request())).status,200);
});
test("status drafts bind the requested recipient, current source clock and object",async()=>{
  const status={object,epoch:1,revisionId:"b".repeat(64),accessor:principal,grantRevision:1,stated:1,signedAt:100000,maxAgeMs:60000,
    zookie:{object,objectVersion:3,snapshotHash:"c".repeat(64)}};
  const result={at:100,fence:view.fence,ownerPub:principal,status};
  let calls=0;const handle=service(async(url,init)=>{calls++;assert.equal(actionName(url),"status-view");
    assert.deepEqual(JSON.parse(String(init?.body)),{object,reader:principal});return Response.json(result);});
  assert.equal((await handle("status-view",request({object,reader:principal}))).status,200);
  assert.equal((await handle("status-view",request({object,reader:"bad"}))).status,400);assert.equal(calls,1);
  for(const bad of [{...result,ownerPub:"bad"},{...result,at:99},{...result,status:{...status,accessor:"other"}},
    {...result,status:{...status,maxAgeMs:60001}},{...result,status:{...status,signedAt:99999}},
    {...result,status:{...status,zookie:{...status.zookie,objectVersion:-1}}}])
    assert.equal((await service(async()=>Response.json(bad))("status-view",request({object,reader:principal}))).status,403);
});
function actionName(url: RequestInfo | URL) { return String(url).split("/").at(-1); }

test("owner views preserve source clocks across transport and session boundaries",async()=>{
  const status={object,epoch:1,revisionId:"b".repeat(64),accessor:principal,grantRevision:1,stated:1,signedAt:100000,maxAgeMs:60000,
    zookie:{object,objectVersion:3,snapshotHash:"c".repeat(64)}};
  for(const action of ["view","status-view"]) {
    const result=action==="view" ? view : {at:100,fence:view.fence,ownerPub:principal,status};
    for(const start of [0,99.9,1000000]) {
      let now=start;
      const handle=createMediaOwnerService(config,"https://s3r.ch",async()=>{now+=0.2;return principal;},
        async()=>{now+=0.2;return Response.json(result);},()=>now);
      const response=await handle(action,request(action==="view"?{object}:{object,reader:principal}));
      assert.equal(response.status,200);assert.deepEqual(await response.json(),result);
    }
    for(const elapsed of [4,-1,NaN]) {
      let now=0;
      const handle=createMediaOwnerService(config,"https://s3r.ch",async()=>principal,
        async()=>{now=elapsed;return Response.json(result);},()=>now);
      assert.equal((await handle(action,request(action==="view"?{object}:{object,reader:principal}))).status,403);
    }
  }
});

test("catalog uses fixed credentials, exact bounded pages and private responses",async()=>{
  const result={at:100,objects:[object],nextPage:1};
  let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.equal(actionName(url),"catalog");
    assert.deepEqual(JSON.parse(String(init?.body)),{page:0});return Response.json(result);});
  const response=await handle("catalog",request({page:0}));
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{...result,principal});
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  for(const body of [{page:-1},{page:16},{page:true},{page:0.5},{page:0,owner:principal},{object}])
    assert.equal((await handle("catalog",request(body))).status,400);
  assert.equal(calls,1);
  for(const bad of [{...result,nextPage:null},{...result,at:-1},{...result,objects:[object,object]},
    {...result,objects:["private-secret"]},{...result,objects:new Array(5).fill(object)},{...result,secret:"hidden"}]) {
    const rejected=await service(async()=>Response.json(bad))("catalog",request({page:0}));
    assert.equal(rejected.status,403);assert.equal(await rejected.text(),"");
  }
  assert.equal((await service(async()=>Response.json({at:100,objects:[],nextPage:null}))("catalog",request({page:15}))).status,200);
});

test("cancellation drafts bind the stable owner, object and recipient",async()=>{
  const grant={object,owner:principal,accessor:principal,from:0,until:1,stated:0,epoch:1,grantRevision:2,itemCiphertextDigest:"a".repeat(64)};
  const draft={at:100,fence:view.fence,ownerPub:principal,grant};
  assert.equal((await service(async()=>Response.json(draft))("cancel-view",request({object,reader:principal}))).status,200);
  for(const bad of [{...draft,ownerPub:"bad"},{...draft,grant:{...grant,owner:"other"}},
    {...draft,grant:{...grant,accessor:"other"}},{...draft,grant:{...grant,object:"other"}},
    {...draft,grant:{...grant,stated:1}},{...draft,grant:{...grant,grantRevision:1}},
    {...draft,grant:{...grant,until:0}},{...draft,grant:{...grant,from:-1}},
    {...draft,grant:{...grant,epoch:0}},{...draft,grant:{...grant,itemCiphertextDigest:"bad"}}])
    assert.equal((await service(async()=>Response.json(bad))("cancel-view",request({object,reader:principal}))).status,403);
});

test("allocation uses the bound principal and separate ACL route without browser authority settings", async()=>{
  const record={object,owner:principal,issuedAt:100,sig:"signed"};let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.equal(String(url),config.origin+"/api/v1/acl/sociacl/media/allocate");
    assert.deepEqual(JSON.parse(String(init?.body)),record);return Response.json({object,accepted:true});});
  assert.equal((await handle("allocate",request(record))).status,200);
  assert.equal((await handle("allocate",request({...record,owner:"foreign"}))).status,403);
  assert.equal((await handle("allocate",request({...record,policy:{}}))).status,400);
  assert.equal(calls,1);
  assert.equal((await service(async()=>Response.json({object:"foreign",accepted:true}))("allocate",request(record))).status,403);
  assert.equal((await service(async()=>Response.json({object,accepted:false}))("allocate",request(record))).status,403);
});

test("upload reconciliation keeps fixed credentials and rejects extra authority or malformed results",async()=>{
  const body={object,operation:"epoch",payload:{document:{},finalization:{}}};let calls=0;
  const handle=service(async(url,init)=>{
    calls++;assert.ok(String(url).endsWith("/owner/upload-state"));assert.deepEqual(JSON.parse(String(init?.body)),body);
    assert.equal(new Headers(init?.headers).get("x-api-key"),"owner-key");return Response.json({at:100,state:"applied"});
  });
  assert.equal((await handle("upload-state",request(body))).status,200);
  for(const changes of [{owner:"foreign"},{at:1},{operation:"status"},{payload:[]}])
    assert.equal((await handle("upload-state",request({...body,...changes}))).status,400);
  assert.equal(calls,1);
  for(const result of [{at:100,state:"allowed"},{at:-1,state:"applied"},{at:100,state:"applied",secret:"no"}])
    assert.equal((await service(async()=>Response.json(result))("upload-state",request(body))).status,403);
});

test("deletion proxy binds drafts to configured tenant and session owner",async()=>{
  const claims={tenant:config.tenant,object,owner:principal,objectVersion:1,fence:view.fence,issuedAt:100000,expiresAt:160000};
  const draft={at:100,ownerPub:principal,claims};
  assert.equal((await service(async()=>Response.json(draft))("delete-view",request())).status,200);
  assert.equal((await service(async()=>Response.json({...draft,claims:{...claims,tenant:"22222222-2222-4222-8222-222222222222"}}))("delete-view",request())).status,403);
  const body={object,at:100,proof:{deletionBytes:"aa",signature:"b".repeat(192)}};
  const result={accepted:true,command:"c".repeat(64),cleanup:"pending"};
  const forwarded=service(async(url,init)=>{assert.ok(String(url).endsWith("/owner/delete"));assert.deepEqual(JSON.parse(String(init?.body)),body);return Response.json(result);});
  assert.deepEqual(await (await forwarded("delete",request(body))).json(),result);
  for(const changed of [{...body,at:true},{...body,writer:principal},{...body,proof:[]},{...body,proof:{deletionBytes:"zz",signature:"b".repeat(192)}}])assert.equal((await forwarded("delete",request(changed))).status,400);
  assert.equal((await service(async()=>Response.json({...result,cleanup:"complete"}))("delete",request(body))).status,403);
});

test("cleanup proxy keeps fixed subject credentials and requires completed acknowledgement",async()=>{
  const result={accepted:true,command:"a".repeat(64),cleanup:"complete"};let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.match(String(url),/owner\/cleanup$/);
    assert.deepEqual(JSON.parse(String(init?.body)),{object});assert.equal(new Headers(init?.headers).get("x-api-key"),"owner-key");
    return Response.json(result);});
  assert.deepEqual(await (await handle("cleanup",request({object}))).json(),result);
  assert.equal((await handle("cleanup",request({object,command:"b".repeat(64)}))).status,400);assert.equal(calls,1);
  for(const bad of [{...result,cleanup:"pending"},{...result,command:"bad"},{...result,accepted:1}])
    assert.equal((await service(async()=>Response.json(bad))("cleanup",request({object}))).status,403);
});

test("cleanup catalog uses fixed subject and rejects foreign or malformed commands",async()=>{
  const result={at:100,objects:[{object,command:"a".repeat(64)}],nextPage:1};
  let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.equal(String(url),config.origin+"/api/v1/acl/sociacl/media/owner/cleanup-catalog");
    assert.equal(new Headers(init?.headers).get("x-api-key"),"owner-key");
    assert.deepEqual(JSON.parse(String(init?.body)),{page:0});return Response.json(result);});
  const response=await handle("cleanup-catalog",request({page:0}));
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{...result,principal});
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  for(const body of [{page:true},{page:16},{page:0,owner:principal},{object}])
    assert.equal((await handle("cleanup-catalog",request(body))).status,400);
  assert.equal(calls,1);
  for(const bad of [{...result,objects:[{object:"media_other",command:"a".repeat(64)}]},
    {...result,objects:[{object,command:"bad"}]},{...result,nextPage:null},{...result,extra:true}])
    assert.equal((await service(async()=>Response.json(bad))("cleanup-catalog",request({page:0}))).status,403);
});

test("registration forwards only the fixed owner's signed object record",async()=>{
  const record={object,owner:principal,issuedAt:100,sig:"signed-record"};let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.ok(String(url).endsWith("/owner/registration"));
    assert.deepEqual(JSON.parse(String(init?.body)),{object,record});return Response.json({accepted:true});});
  assert.equal((await handle("registration",request({object,record}))).status,200);
  for(const bad of [{object,record:{...record,owner:"other"}},{object,record:{...record,object:"other"}},{object,record:null}])
    assert.equal((await handle("registration",request(bad))).status,400);
  assert.equal(calls,1);
  for(const result of [{accepted:false},{accepted:true,extra:"private"}])
    assert.equal((await service(async()=>Response.json(result))("registration",request({object,record}))).status,403);
});

test("next epoch context proxy binds owner and permits only object selection",async()=>{
  const context={at:100,fence:view.fence,snapshot:view.snapshot,owner:principal,ownerPub:principal,
    previousEpoch:1,previousFinalizationId:"d".repeat(64),bindings:{}};
  let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.ok(String(url).endsWith("/owner/epoch-view"));
    assert.deepEqual(JSON.parse(String(init?.body)),{object});return Response.json(context);});
  const response=await handle("epoch-view",request());assert.equal(response.status,200);assert.deepEqual(await response.json(),context);
  for(const body of [{object,owner:principal},{object,previousEpoch:1},{object,reader:principal}])
    assert.equal((await handle("epoch-view",request(body))).status,400);
  assert.equal(calls,1);
  for(const changes of [{owner:"foreign"},{ownerPub:"bad"},{previousEpoch:0},{previousEpoch:Number.MAX_SAFE_INTEGER},
    {previousFinalizationId:"bad"},{at:-1},{fence:"bad"},{snapshot:{entries:[]} ,bindings:[]},{snapshot:{entries:new Array(65).fill({})}}])
    assert.equal((await service(async()=>Response.json({...context,...changes}))("epoch-view",request())).status,403);
  let resolveCalls=0;
  const changing=service(async()=>Response.json(context),async()=>++resolveCalls===1?principal:"foreign");
  assert.equal((await changing("epoch-view",request())).status,403);
});

const shareContext=(owner:string,reader:string,object:string)=>{
  const grants=[owner,reader].map(accessor=>({object,owner,accessor,from:100000,until:200000,stated:1,epoch:2,grantRevision:2,itemCiphertextDigest:"b".repeat(64)}));
  return {at:100,fence:"a".repeat(64),owner,ownerPub:owner,reader,previousEpoch:1,previousFinalizationId:"d".repeat(64),grants,
    snapshot:{entries:grants.map(g=>({accessor:g.accessor,grantRevision:g.grantRevision,stated:1,from:g.from,until:g.until,scope:"direct",setId:"",hamState:0}))},
    bindings:{[owner]:{pub:owner,epub:"axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY.T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU",head:0},[reader]:{pub:reader,epub:"fPJ7GI0DT36KUjgDBLUaw8CJaeJ38hs1pgtI_EdmmXg.B3dVENuO0EApPZrGn3Qw27p9reY86YIpngS3nSJ4c9E",head:0}}};
};

test("share proxy binds owner and recipient and checks the projected snapshot",async()=>{
  const reader="CNmZBXuj0tlpJgBFxVuX8IkCWVmm9DTWUdIH0Z-5bp5P4Ohuvg5k-FuWqcdSld9h.joDx-lsbPO23v-jf_W26dLJ12HW8bMQ-kE5QXyVqtCVf_UPpTTniLWFQHnAKlA6A";
  const context=shareContext(principal,reader,object);let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.ok(String(url).endsWith("/owner/share-view"));
    assert.deepEqual(JSON.parse(String(init?.body)),{object,reader});return Response.json(context);});
  assert.equal((await handle("share-view",request({object,reader}))).status,200);
  for(const body of [{object,reader,owner:principal},{object,reader:"bad"},{object}])
    assert.equal((await handle("share-view",request(body))).status,400);
  assert.equal(calls,1);
  assert.equal((await service(async()=>Response.json({...context,snapshot:{entries:[]}}))("share-view",request({object,reader}))).status,403);
  let resolves=0;
  assert.equal((await service(async()=>Response.json(context),async()=>++resolves===1?principal:reader)("share-view",request({object,reader}))).status,403);
});

test("share reconciliation proxy keeps caller scope and bounded state responses",async()=>{
  const body={object,operation:"grant",payload:{claims:{}}};let calls=0;
  const handle=service(async(url,init)=>{calls++;assert.ok(String(url).endsWith("/share-check"));assert.deepEqual(JSON.parse(String(init?.body)),body);return Response.json({at:100,state:"absent",fence:view.fence});});
  assert.equal((await handle("share-check",request(body))).status,200);
  for(const bad of [{...body,owner:principal},{...body,operation:"policy"},{...body,payload:[]}])assert.equal((await handle("share-check",request(bad))).status,400);
  assert.equal(calls,1);
  assert.equal((await service(async()=>Response.json({at:100,state:"write-now"}))("share-check",request(body))).status,403);
});

test("unshare proxy verifies the cancellation projection without a removed-reader binding",async()=>{
  const reader="CNmZBXuj0tlpJgBFxVuX8IkCWVmm9DTWUdIH0Z-5bp5P4Ohuvg5k-FuWqcdSld9h.joDx-lsbPO23v-jf_W26dLJ12HW8bMQ-kE5QXyVqtCVf_UPpTTniLWFQHnAKlA6A";
  const context=shareContext(principal,reader,object);context.grants[1].stated=0;context.snapshot.entries[1].stated=0;Reflect.deleteProperty(context.bindings,reader);
  assert.equal((await service(async()=>Response.json(context))("unshare-view",request({object,reader}))).status,200);
  assert.equal((await service(async()=>Response.json(context))("share-view",request({object,reader}))).status,403);
});
