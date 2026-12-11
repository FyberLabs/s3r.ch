// Pure parser units; no signing, transport or storage.
import test from "node:test";
import assert from "node:assert/strict";
import {parseItemGrantCommand as command,parseItemGrantResult as result,parseItemGrantClaims} from "./media-group-item-grant";
const owner="qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
const reader="CNmZBXuj0tlpJgBFxVuX8IkCWVmm9DTWUdIH0Z-5bp5P4Ohuvg5k-FuWqcdSld9h.joDx-lsbPO23v-jf_W26dLJ12HW8bMQ-kE5QXyVqtCVf_UPpTTniLWFQHnAKlA6A";
const object="media_p_aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f_11111111111111111111111111111111";
const scope={predicate:"same-group" as const,set:object.replace("media_","set_")},fence="a".repeat(64);
const draft={object,...scope,reader,withdraw:false};
const claims={object,owner,accessor:reader,from:100000,until:7400000,stated:1 as const,epoch:2,grantRevision:1,itemCiphertextDigest:fence};

const payload={claims,proof:{grantBytes:"ab",signature:"a".repeat(192)}};
const append={object,...scope,at:100,fence,payload};
const view={at:100,fence,ownerPub:owner,grant:claims};
test("grant parsing detaches exact owner and recipient context",()=>{
  assert.deepEqual(command("item-grant-view",draft,owner),draft);
  const held=command("item-grant-append",append,owner);assert.deepEqual(held,append);assert.notEqual(held.payload,payload);
  assert.deepEqual(command("item-grant-state",{object,...scope,payload},owner),{object,...scope,payload});
  assert.deepEqual(result("item-grant-view",view,draft,100,owner),view);
  assert.deepEqual(result("item-grant-append",{accepted:true},append,100,owner),{accepted:true});
  for(const state of ["applied","absent"])assert.deepEqual(result("item-grant-state",{at:100,state,frozen:true},append,100,owner),{at:100,state,frozen:true});
  const cancelled={...claims,stated:0,from:0,until:1};
  assert.ok(result("item-grant-view",{...view,grant:cancelled},{...draft,withdraw:true},100,owner));
});
test("claims refuse ambiguous fields, scope changes and unsafe numeric values",()=>{
  for(const bad of [null,{},[],{...claims,extra:1},{...claims,object:scope.set},{...claims,owner:reader},{...claims,accessor:"bad"},
    ...["from","until","epoch","grantRevision"].flatMap(k=>[false,-1,1.5,Number.MAX_SAFE_INTEGER+1].map(v=>({...claims,[k]:v}))),
    {...claims,until:claims.from},{...claims,stated:2},{...claims,epoch:0},{...claims,grantRevision:0},{...claims,itemCiphertextDigest:"A".repeat(64)}])
    assert.throws(()=>parseItemGrantClaims(bad,object,owner));
});
test("commands reject ownership, proof and transport shape mismatches",()=>{
  for(const bad of [null,{},[],{...draft,extra:1},{...draft,reader:"bad"},{...draft,withdraw:1},{...draft,object:scope.set},{...draft,predicate:"direct"}])
    assert.throws(()=>command("item-grant-view",bad,owner));
  assert.throws(()=>command("item-grant-view",draft,reader));assert.throws(()=>command("item-grant-view",draft,"bad"));
  for(const bad of [{...append,at:-1},{...append,fence:"bad"},{...append,payload:null},
    ...[{grantBytes:"a",signature:"a".repeat(192)},{grantBytes:"AB",signature:"a".repeat(192)},
      {grantBytes:"ab",signature:"a"},{grantBytes:"ab".repeat(2200),signature:"a".repeat(192)},null].map(proof=>({...append,payload:{claims,proof}}))])
    assert.throws(()=>command("item-grant-append",bad,owner));
});
test("responses reject stale and mismatched signing drafts",()=>{
  for(const bad of [null,{}, {...view,at:95},{...view,at:102},{...view,at:false},{...view,fence:"bad"},{...view,ownerPub:"bad"},
    {...view,grant:{...claims,accessor:owner}},{...view,grant:{...claims,stated:0}},{...view,grant:{...claims,from:99000}}])
    assert.throws(()=>result("item-grant-view",bad,draft,100,owner));
  assert.throws(()=>result("item-grant-view",view,draft,NaN,owner));
  for(const bad of [{accepted:false},{accepted:true,extra:1},null])assert.throws(()=>result("item-grant-append",bad,append,100,owner));
  for(const bad of [{at:100,state:"other",frozen:false},{at:100,state:"applied",frozen:0}])assert.throws(()=>result("item-grant-state",bad,append,100,owner));
});
