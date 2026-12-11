// Protected owner/wrap service composition contracts run in CI only.
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createAllocatedMediaService} from "./allocated-media-service";
const object="media_p_aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f_11111111111111111111111111111111";
const owner="qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
const record={object,owner,issuedAt:100,sig:"signed-record"};
const bytes=new Uint8Array(33);bytes.set([0x73,0x33,0x6d,1]);
const digest=createHash("sha256").update(bytes).digest("hex");
function request(method:string,origin="https://s3r.ch"){
  return new Request("https://s3r.ch/api/media/"+object,{method,headers:{origin,
    ...(method==="POST"?{"content-type":"application/json"}:{}),
    ...(method==="PUT"?{"content-type":"application/octet-stream","content-length":"33","x-media-sha256":digest}:{})},
    body:method==="POST"?JSON.stringify(record):method==="PUT"?new Uint8Array(bytes):undefined});
}
test("registration confirms the native source without duplicate storage and reads use private wraps",async()=>{
  const actions:string[]=[];let uploads=0,wraps=0;
  const service=createAllocatedMediaService({origin:"https://s3r.ch",
    allocated:{reference:async()=>({digest,length:33}),get:async()=>bytes,put:async()=>{uploads++;}},
    owner:()=>async(action,input)=>{actions.push(action);assert.equal(input.headers.get("content-type"),"application/json");
      assert.deepEqual(await input.json(),action==="registration"?{object,record}:{object});return Response.json({accepted:true});},
    wrap:()=>async input=>{wraps++;assert.deepEqual(await input.json(),{object});return Response.json({});},
  });
  assert.equal((await service(request("POST"),object)).status,201);assert.equal(uploads,0);
  assert.deepEqual(actions,["view","registration","registration"]);
  assert.equal((await service(request("PUT"),object)).status,201);assert.equal(uploads,1);
  assert.equal((await service(request("GET"),object)).status,200);assert.equal(wraps,2);
  assert.equal((await service(request("DELETE"),object)).status,405);
});
test("missing authority and revoked source deny before and after storage",async()=>{
  let puts=0,reads=0;
  const allocated={reference:async()=>({digest,length:33}),get:async()=>{reads++;return bytes;},put:async()=>{puts++;}};
  const missing=createAllocatedMediaService({origin:"https://s3r.ch",allocated,owner:()=>null,wrap:()=>null});
  for(const method of ["POST","GET","PUT"])assert.equal((await missing(request(method),object)).status,403);
  assert.equal(puts+reads,0);
  let wrapCalls=0;
  const changed=createAllocatedMediaService({origin:"https://s3r.ch",allocated,
    owner:()=>async()=>new Response(null,{status:403}),
    wrap:()=>async()=>new Response(null,{status:++wrapCalls===1?200:403})});
  assert.equal((await changed(request("GET"),object)).status,403);assert.equal(reads,1);
  assert.equal((await changed(request("POST"),object)).status,403);
  assert.equal((await changed(request("PUT","https://evil.example"),object)).status,403);assert.equal(puts,0);
});

test("group query never falls back to direct wraps or admits malformed scope",async()=>{
 let direct=0,group=0,reads=0;
 const service=createAllocatedMediaService({origin:'https://s3r.ch',owner:()=>null,
  wrap:()=>async()=>{direct++;return new Response(null,{status:200});},
  group:()=>async(action,request)=>{group++;assert.equal(action,'item-wrap-read');assert.deepEqual(await request.json(),{object,predicate:'same-group',set:object.replace('media_','set_')});return new Response(null,{status:403});},
  allocated:{reference:async()=>({digest,length:33}),get:async()=>{reads++;return bytes;},put:async()=>{throw Error();}}});
 const query=new URLSearchParams({predicate:'same-group',set:object.replace('media_','set_')});
 const get=(suffix:string)=>service(new Request('https://s3r.ch/api/media/'+object+'?'+suffix,{headers:{origin:'https://s3r.ch'}}),object);
 assert.equal((await get(String(query))).status,403);assert.equal(group,1);
 for(const suffix of ['predicate=same-group',String(query)+'&set=other',String(query)+'&reader=injected','predicate=public&set=invalid'])assert.equal((await get(suffix)).status,403);
 assert.equal(group,1);assert.equal(direct,0);assert.equal(reads,0);
});
