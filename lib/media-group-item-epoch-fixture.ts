// Shape-only fixture. Signatures are placeholders, not cryptographic proofs.
export const owner="qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
export const reader="CNmZBXuj0tlpJgBFxVuX8IkCWVmm9DTWUdIH0Z-5bp5P4Ohuvg5k-FuWqcdSld9h.joDx-lsbPO23v-jf_W26dLJ12HW8bMQ-kE5QXyVqtCVf_UPpTTniLWFQHnAKlA6A";
export const object="media_p_aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f_11111111111111111111111111111111";
export const scope={predicate:"same-group" as const,set:object.replace("media_","set_")};
const grant={object,owner,accessor:owner,from:0,until:10_000_000,stated:1,epoch:2,grantRevision:2,itemCiphertextDigest:"a".repeat(64)};
const direct={accessor:owner,from:0,until:grant.until,stated:1,grantRevision:2,scope:"direct",setId:"",hamState:0};
const group={...direct,accessor:reader,scope:scope.predicate,setId:scope.set,hamState:2};
export const plan={at:100,fence:"b".repeat(64),owner,ownerPub:owner,...scope,previousEpoch:1,previousFinalizationId:"c".repeat(64),
  settleWindowMs:3600000,keyCommitment:"d".repeat(64),grants:[grant],bindings:{[owner]:{pub:owner,epub:"axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY.T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU",head:0}},groupReaders:[reader],
  snapshot:{entries:[direct,group],objectSet:{predicate:scope.predicate,setId:scope.set,stated:1,hamState:1}}};

export function savedEpoch(){
  const manifest={object,previousEpoch:1,epoch:2,deviceId:"browser",keyCommitment:plan.keyCommitment,
    settleWindowMs:plan.settleWindowMs,aclSnapshot:"e".repeat(64),revisionId:"f".repeat(64),signature:"a".repeat(192)};
  return structuredClone({ownerPub:owner,plan:structuredClone(plan),body:{object,...scope,at:100,fence:plan.fence,payload:{
    grants:plan.grants.map(claims=>({claims,proof:{grantBytes:"aa",signature:"b".repeat(192)}})),
    document:{manifest,snapshot:plan.snapshot},finalization:{object,previousEpoch:1,epoch:2,revisionId:manifest.revisionId,
      candidateRevisionIds:[manifest.revisionId],previousFinalizationId:plan.previousFinalizationId,finalizationId:"c".repeat(64),signature:"d".repeat(192)}}}});
}
