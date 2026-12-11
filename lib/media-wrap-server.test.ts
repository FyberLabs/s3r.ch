// HTTP and identity contracts: executed in CI only.
import test from "node:test";
import assert from "node:assert/strict";
import { createMediaWrapService, parseMediaReaderConfig } from "./media-wrap-service";
const principal="qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
const object="media_p_aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f_11111111111111111111111111111111";
const tenant="11111111-1111-4111-8111-111111111111";
const config={origin:"https://gateway.example",tenant,readers:[{principal,apiKey:"reader-one-key"}]};
const payload={context:{object,epoch:1,revisionId:"a".repeat(64)},readerEpub:"axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY.T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU",expiresAt:102,wrapBase64:"e30="};
const request=(body:unknown={object},headers:Record<string,string>={})=>new Request("https://s3r.ch/api/media/read-wrap",{
  method:"POST",headers:{origin:"https://s3r.ch","content-type":"application/json",...headers},body:JSON.stringify(body)});
test("only the configured subject credential is sent, with an object-only body",async()=>{
  let resolves=0;
  const service=createMediaWrapService(config,"https://s3r.ch",async()=>{resolves++;return principal;},async(url,init)=>{
    assert.equal(String(url),"https://gateway.example/api/v1/acl/sociacl/media/read-wrap");
    assert.deepEqual(JSON.parse(String(init?.body)),{object});
    assert.equal(new Headers(init?.headers).get("x-api-key"),"reader-one-key");
    assert.equal(init?.redirect,"error");return Response.json(payload);
  },()=>100);
  const response=await service(request());assert.equal(response.status,200);
  assert.deepEqual(await response.json(),payload);assert.equal(resolves,2);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
});
test("forged reader, origin, malformed body and missing principal never reach provider",async()=>{
  let calls=0;const fetcher=async()=>{calls++;return Response.json(payload);};
  const service=createMediaWrapService(config,"https://s3r.ch",async()=>principal,fetcher,()=>100);
  for(const req of [request({object,reader:principal}),request({object:"bad"}),request({object},{origin:"https://evil.example"}),
    request({object},{"content-encoding":"gzip"}),request({object},{"content-type":"text/plain"})])
    assert.notEqual((await service(req)).status,200);
  const missing=createMediaWrapService(config,"https://s3r.ch",async()=>null,fetcher,()=>100);
  assert.equal((await missing(request())).status,403);assert.equal(calls,0);
});
test("rotation, expiry and provider refusals withhold delivery",async()=>{
  let count=0;
  const rotated=createMediaWrapService(config,"https://s3r.ch",async()=>++count===1?principal:null,async()=>Response.json(payload),()=>100);
  assert.equal((await rotated(request())).status,403);
  for(const response of [new Response(null,{status:403}),Response.json({...payload,expiresAt:100}),
    Response.json({...payload,expiresAt:104}),Response.json({...payload,extra:true}),new Response("x"),
    Response.json({...payload,context:{...payload.context,object:"other"}}),Response.json({...payload,readerEpub:"invalid"}),
    Response.json({...payload,wrapBase64:"!"})]){
    const service=createMediaWrapService(config,"https://s3r.ch",async()=>principal,async()=>response,()=>100);
    assert.notEqual((await service(request())).status,200);
  }
});
test("same-reader concurrent delivery is bounded and capacity is released",async()=>{
  let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
  const service=createMediaWrapService(config,"https://s3r.ch",async()=>principal,async()=>{await held;return Response.json(payload);},()=>100);
  const first=service(request());await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await service(request())).status,429);release();assert.equal((await first).status,200);
  assert.equal((await service(request())).status,200);
});
test("configuration rejects shared credentials, invalid tenant and unsafe origins",()=>{
  assert.deepEqual(parseMediaReaderConfig(JSON.stringify(config)),config);
  for(const value of [{...config,tenant:"wallet"},{...config,origin:"http://gateway.example"},
    {...config,readers:[]},{...config,readers:[...config.readers,...config.readers]},
    {...config,readers:[{principal,apiKey:"key\n"}]},{...config,extra:true},null])
    assert.throws(()=>parseMediaReaderConfig(JSON.stringify(value)));
});

test("reader catalog shares fixed credentials and concurrency with wrap reads",async()=>{
  let release!:()=>void;const waiting=new Promise<void>(resolve=>{release=resolve;});
  const service=createMediaWrapService(config,"https://s3r.ch",async()=>principal,async(url,init)=>{
    assert.equal(String(url),"https://gateway.example/api/v1/acl/sociacl/media/catalog");
    assert.deepEqual(JSON.parse(String(init?.body)),{page:0});
    assert.equal(new Headers(init?.headers).get("x-api-key"),"reader-one-key");
    await waiting;return Response.json({at:100,objects:[],nextPage:1});
  },()=>100);
  const first=service(request({page:0}),"catalog");await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await service(request())).status,429);release();
  const response=await first;assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{at:100,objects:[],nextPage:1,principal});
  assert.equal(response.headers.get("cache-control"),"private, no-store");
});
test("reader catalog rejects client-selected readers, owned IDs and changed sessions",async()=>{
  let calls=0;const service=createMediaWrapService(config,"https://s3r.ch",async()=>principal,async()=>{
    calls++;return Response.json({at:100,objects:[object],nextPage:1});
  },()=>100);
  for(const body of [{page:true},{page:16},{page:0,reader:principal}])assert.equal((await service(request(body),"catalog")).status,400);
  assert.equal(calls,0);assert.equal((await service(request({page:0}),"catalog")).status,503);
  let resolves=0;
  const changed=createMediaWrapService(config,"https://s3r.ch",async()=>++resolves===1?principal:null,
    async()=>Response.json({at:100,objects:[],nextPage:1}),()=>100);
  assert.equal((await changed(request({page:0}),"catalog")).status,403);
});
