import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
// Pure shape units: no HTTP, browser, signing or native authority execution.
import test from "node:test";
import assert from "node:assert/strict";
import {parseGroupCommand,parseGroupCommandResult} from "./media-group-command";
const owner="qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
const object="media_p_aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f_11111111111111111111111111111111";
const body={object,predicate:"same-group",set:object.replace("media_","set_")};
const result={...body,at:100,expiresAt:102,fence:"a".repeat(64),ownerPub:owner,
  item:{epoch:1,revisionId:"b".repeat(64),digest:"c".repeat(64)},
  group:{epoch:1,revisionId:"d".repeat(64),keyCommitment:"e".repeat(64)}};
const parse=(v:unknown)=>parseGroupCommandResult("item-view",v,body,100);
test("item preparation fixes the owned object and snapshots accepted context",()=>{
  assert.deepEqual(parseGroupCommand("item-view",body,owner),body);
  const other="CNmZBXuj0tlpJgBFxVuX8IkCWVmm9DTWUdIH0Z-5bp5P4Ohuvg5k-FuWqcdSld9h.joDx-lsbPO23v-jf_W26dLJ12HW8bMQ-kE5QXyVqtCVf_UPpTTniLWFQHnAKlA6A";
  const point=other.split(".").map(part=>Buffer.from(part,"base64url").toString("hex")).join("");
  const foreignGroup={...body,set:"set_p_"+point+"_"+"2".repeat(32)};
  assert.deepEqual(parseGroupCommand("item-view",foreignGroup,owner),foreignGroup);
  assert.throws(()=>parseGroupCommand("item-view",body,other));
  const rotated={...result,...foreignGroup,ownerPub:other};
  assert.deepEqual(parseGroupCommandResult("item-view",rotated,foreignGroup,100),rotated);
  const parsed=parse(result);assert.deepEqual(parsed,result);assert.notEqual(parsed,result);
  for(const object of [null,"bad",body.set])assert.throws(()=>parseGroupCommand("item-view",{...body,object},owner));
  assert.throws(()=>parseGroupCommand("item-view",{...body,owner},owner));
  assert.throws(()=>parseGroupCommand("item-view",body,"bad"));
});
test("item preparation rejects expired, mismatched or malformed context",()=>{
  for(const patch of [{extra:true},{object:"other"},{predicate:"named-circle"},{set:"other"},{fence:"bad"},
      {ownerPub:null},{ownerPub:"bad"},{expiresAt:100},{expiresAt:103},{expiresAt:true},{at:95},{at:102},
      {at:99,expiresAt:102},{item:{}},{group:{}}])assert.throws(()=>parse({...result,...patch}));
  for(const field of ["item","group"] as const){
    for(const patch of [{epoch:0},{epoch:true},{revisionId:"bad"},field==="item"?{digest:"bad"}:{keyCommitment:"bad"}])
      assert.throws(()=>parse({...result,[field]:{...result[field],...patch}}));
  }
});

const authority={at:100,fence:"a".repeat(64),objectVersion:1,projection:null,ownerPub:owner};
const parseAuthority=(v:unknown)=>parseGroupCommandResult("item-authority-view",v,{object},100);
test("current item authority takes only an owned object and allows a rotated signing key",()=>{
  assert.deepEqual(parseGroupCommand("item-authority-view",{object},owner),{object});
  for(const bad of [{object:body.set},{object:"bad"},{object,owner},{...body},{object,at:100}])
    assert.throws(()=>parseGroupCommand("item-authority-view",bad,owner));
  assert.throws(()=>parseGroupCommand("item-authority-view",{object},"bad"));
  const parsed=parseAuthority(authority);assert.deepEqual(parsed,authority);assert.notEqual(parsed,authority);
  const rotated=forumRotationTestPub(2);
  assert.deepEqual(parseAuthority({...authority,ownerPub:rotated}),{...authority,ownerPub:rotated});
});
test("current item authority refuses stale, foreign or inconsistent projections",()=>{
  for(const patch of [{extra:true},{at:95},{at:102},{at:true},{fence:"bad"},{ownerPub:"bad"},
      {objectVersion:-1},{objectVersion:true},{projection:{}}])assert.throws(()=>parseAuthority({...authority,...patch}));
  const edge={predicate:body.predicate,setId:body.set,stated:1,hamState:2};
  const member={...edge,accessor:owner};
  const projection={object,set:body.set,predicate:body.predicate,members:[],snapshot:{objectSet:edge,members:[member]}};
  assert.deepEqual(parseAuthority({...authority,projection}),{...authority,projection});
  assert.throws(()=>parseAuthority({...authority,projection:{...projection,object:"other"}}));
  assert.throws(()=>parseAuthority({...authority,projection:{...projection,members:[owner]}}));
  assert.throws(()=>parseAuthority({...authority,projection:{...projection,snapshot:{...projection.snapshot,members:[member,member]}}}));
});
