import { spanFetch } from "./spanopticon";
import { hasExactFields } from "./identity/exact-fields";
import {snapshotOwnerGroupDraft,signOwnerGroupRow,type OwnerGroupRowKind} from "./media-group-signing";
import { parseMediaGroupWriteState, parseMediaGroupAuthority, parseMediaGroupPolicyView, parseMediaGroupPolicy, parseMediaGroupScope, parseMediaGroupView, parseMediaGroupAppend } from "./media-group";
import { parseMediaSharePlan } from "./media-share";
import { parseMediaDeletionDraft, parseMediaDeletionIntent, type MediaDeletionIntent } from "./media-deletion";
import { parseForumObjectRecord, type UnverifiedObjectRecord } from "./identity/forum-object-record";
import { isMediaCatalogPageNumber, parseMediaCatalogPage, parseMediaCleanupPage } from "./media-catalog";
import { signPrivateMediaGroupConfig, signPrivateMediaGrant, signPrivateMediaEpoch, signPrivateMediaFinalization, signPrivateMediaStatus, signPrivateMediaDeletion } from "sociacl-ids/private-media";
import type { ItemReaderWrap } from "sociacl-ids";
import type { MediaCiphertextReference } from "./media-client";
import { MEDIA_STORED_MAX } from "./media-crypto";
import { readBoundedIdentityJson } from "./identity/bounded-json";
import { isCanonicalObjectId } from "./identity/object-id";
import { isSeaEncryptionKey } from "./identity/encryption-key";
import { isSeaPubkey } from "./identity/forum-check";

export class PrivateMediaConflict extends Error {
  constructor() { super("Private media changed; refresh and reconcile before signing again"); }
}
const exact = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  hasExactFields(value, keys);
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const objectOK = (object: string) => object.startsWith("media_") && isCanonicalObjectId(object);

/** Owner writes never retry automatically. A lost response requires explicit
 * reconciliation against a new protected view before another signature. */
export function createPrivateMediaOwner(fetcher: typeof fetch = spanFetch, clock = () => performance.now() / 1000) {
  const fetchedAt = new WeakMap<object, number>();
  async function request(action: string, body: unknown, signal: AbortSignal): Promise<Record<string, unknown>> {
    const started=clock();
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(action === "allocate" ? 6000 : 4000)]), encoded=JSON.stringify(body);
    if (new TextEncoder().encode(encoded).length>100000) throw Error("Private media request too large");
    deadline.throwIfAborted();
    const response=await fetcher("/media/owner/"+action,{method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",
      headers:{"Content-Type":"application/json"},body:encoded,signal:deadline});
    if(response.status!==200 || response.headers.get("content-type")?.split(";")[0]!=="application/json") {
      await response.body?.cancel().catch(()=>{});
      if(response.status===409) throw new PrivateMediaConflict();
      throw Error("Private media operation refused");
    }
    // Fetch already decodes browser compression; bound the decoded stream.
    const result=await readBoundedIdentityJson(response,262144,deadline);
    deadline.throwIfAborted();
    if(!result || typeof result!=="object" || Array.isArray(result))throw Error("Invalid private media response");
    fetchedAt.set(result,started);
    return result as Record<string,unknown>;
  }
  function current(view: Record<string,unknown>) {
    const started=fetchedAt.get(view), elapsed=started===undefined ? Number.NaN : clock()-started;
    if(!Number.isSafeInteger(view.at) || (view.at as number)<0 || !digest(view.fence) ||
        !Number.isFinite(elapsed) || elapsed<0 || elapsed>=4)throw new PrivateMediaConflict();
  }
  async function view(object: string, owner: string, signal: AbortSignal): Promise<Record<string,unknown> & {key:string}> {
    if(!objectOK(object) || !isSeaPubkey(owner))throw Error("Invalid private media owner");
    const result=await request("view",{object},signal);current(result);
    if(!exact(result,["at","fence","snapshot","objectVersion","owner","bindings"]) || result.owner!==owner ||
        !result.bindings || typeof result.bindings!=="object" || Array.isArray(result.bindings))throw Error("Invalid private media owner view");
    const binding=(result.bindings as Record<string,unknown>)[owner];
    const pub=binding && typeof binding==="object" ? (binding as Record<string,unknown>).pub : null;
    if(typeof pub!=="string" || !isSeaPubkey(pub))throw Error("Invalid private media owner key");
    return Object.assign(result,{key:pub});
  }
  async function mutate(object: string, held: Record<string,unknown>, operation: string, payload: unknown, signal: AbortSignal) {
    current(held);signal.throwIfAborted();
    const result=await request("mutate",{object,at:held.at,fence:held.fence,operation,payload},signal);
    if(!exact(result,["accepted"]) || result.accepted!==true)throw Error("Private media write refused");
  }
  async function groupCheck(object:string,draft:ReturnType<typeof parseMediaGroupAppend>,signal:AbortSignal) {
    if(!objectOK(object))throw Error("Invalid media group object");
    const held=await request("group-check",{object,...draft},signal);
    current(held);parseMediaGroupWriteState(held);
    return held as ReturnType<typeof parseMediaGroupWriteState>;
  }
  async function withKey<T>(scalar: Uint8Array, signal: AbortSignal | undefined,
    operation: (held: Uint8Array, deadline: AbortSignal)=>Promise<T>): Promise<T> {
    if(!(scalar instanceof Uint8Array) || scalar.length!==48)throw Error("Invalid private media key");
    const held=new Uint8Array(scalar),deadline=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(10000)]);
    try { deadline.throwIfAborted();return await operation(held,deadline); }
    finally { held.fill(0); }
  }
  async function publish(object: string, owner: string, reader: string, wrap: ItemReaderWrap,
      reference: MediaCiphertextReference, signal?: AbortSignal, sharing=false) {
      if(!exact(wrap,["object","epoch","revisionId","scope","target","targetId","wrappedKey"]) ||
          !exact(reference,["sha256","length"]) || wrap.scope!=="item-dek" || wrap.target!=="reader-epub" ||
          typeof wrap.wrappedKey!=="string" || wrap.wrappedKey.length>60000 || !/^(?:[a-f0-9]{2})+$/.test(wrap.wrappedKey) ||
          !Number.isSafeInteger(wrap.epoch) || wrap.epoch<1 || !digest(wrap.revisionId))throw Error("Invalid private media wrap material");
      const material=structuredClone({wrap,reference});
      if(!objectOK(object) || !isSeaPubkey(reader) || material.wrap.object!==object || !isSeaEncryptionKey(material.wrap.targetId) ||
          !digest(material.reference.sha256) || !Number.isSafeInteger(material.reference.length) || material.reference.length<33 || material.reference.length>MEDIA_STORED_MAX)
        throw Error("Invalid private media wrap material");
      const bytes=new TextEncoder().encode(JSON.stringify(material));
      if(!bytes.length || bytes.length>65536)throw Error("Private media wrap too large");
      const deadline=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(10000)]);
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      const metadata={reader,record:hash,digest:hash,epoch:material.wrap.epoch,revisionId:material.wrap.revisionId,
        readerEpub:material.wrap.targetId,itemDigest:material.reference.sha256};
      const held=sharing?await request("share-check",{object,operation:"wrap",payload:metadata},deadline):await view(object,owner,deadline);
      current(held);
      if(sharing) {
        if(!exact(held,["at","state","fence"])||!["absent","applied","conflict"].includes(held.state as string))throw new PrivateMediaConflict();
        if(held.state==="conflict")throw new PrivateMediaConflict();
        if(held.state==="applied")return hash;
      }
      const result=await request("publish-wrap",{object,at:held.at,fence:held.fence,
        metadata,
        wrapBase64:btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(""))},deadline);
      if(!exact(result,["record","digest"]) || result.record!==hash || result.digest!==hash)throw Error("Private media publication refused");
      return hash;
    }
  return Object.freeze({
    async prepareGroupRow(object:string,scope:unknown,kind:OwnerGroupRowKind,input:unknown,owner:string,scalar:Uint8Array,signal?:AbortSignal) {
      const heldScope=parseMediaGroupScope(scope),draft=snapshotOwnerGroupDraft(input);
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await view(object,owner,deadline);
        const row=signOwnerGroupRow(kind,draft,heldScope,object,owner,held.at as number,key,held.key);
        current(held);deadline.throwIfAborted();return row;
      });
    },
    async groupAuthorityView(object:string,owner:string,signal?:AbortSignal) {
      if(!objectOK(object)||!isSeaPubkey(owner))throw Error("Invalid media group owner");
      const held=await request("group-authority-view",{object},signal??new AbortController().signal);
      current(held);return parseMediaGroupAuthority(held,object,owner);
    },
    async groupPolicyView(object:string,scope:unknown,signal?:AbortSignal) {
      if(!objectOK(object))throw Error("Invalid media group object");
      const heldScope=parseMediaGroupScope(scope),held=await request("group-policy-view",{object,...heldScope},signal??new AbortController().signal);
      current(held);return parseMediaGroupPolicyView(held,heldScope);
    },
    async prepareGroupPolicy(object:string,scope:unknown,settleWindowMs:number,owner:string,scalar:Uint8Array,signal?:AbortSignal) {
      const heldScope=parseMediaGroupScope(scope);
      return withKey(scalar,signal,async(key,deadline)=>{
        if(!objectOK(object)||!isSeaPubkey(owner))throw Error("Invalid media group owner");
        const held=await request("group-policy-view",{object,...heldScope},deadline);
        current(held);const draft=parseMediaGroupPolicyView(held,heldScope);
        if(draft.context.owner!==owner)throw Error("Group policy requires the set owner");
        const signed=signPrivateMediaGroupConfig({owner,setId:heldScope.set,predicate:heldScope.predicate,
          settleWindowMs,configRevision:(draft.config?.configRevision??0)+1},key,draft.context.ownerPub);
        current(held);deadline.throwIfAborted();return signed;
      });
    },
    async appendGroupPolicy(object:string,scope:unknown,config:unknown,signal?:AbortSignal) {
      if(!objectOK(object))throw Error("Invalid media group object");
      const heldScope=parseMediaGroupScope(scope),signed=parseMediaGroupPolicy(config,heldScope),deadline=signal??new AbortController().signal;
      const held=await request("group-policy-view",{object,...heldScope},deadline);
      parseMediaGroupPolicyView(held,heldScope);current(held);deadline.throwIfAborted();
      const result=await request("group-policy-append",{object,at:held.at,fence:held.fence,...heldScope,config:signed},deadline);
      if(!exact(result,["accepted"])||result.accepted!==true)throw Error("Media group policy refused");
    },
    async groupView(object:string,signal?:AbortSignal) {
      const held=await request("group-view",{object},signal??new AbortController().signal);current(held);
      return parseMediaGroupView(held,object);
    },
    async groupRowsState(object:string,input:unknown,signal?:AbortSignal) {
      const draft=parseMediaGroupAppend(input),deadline=signal??new AbortController().signal;
      return parseMediaGroupWriteState(await groupCheck(object,draft,deadline));
    },
    async appendGroupRows(object:string,input:unknown,signal?:AbortSignal) {
      if(!objectOK(object))throw Error("Invalid media group object");
      const draft=parseMediaGroupAppend(input),deadline=signal??new AbortController().signal;
      const held=await groupCheck(object,draft,deadline);
      current(held);deadline.throwIfAborted();
      if(held.state==="applied")return;
      const result=await request("group-append",{object,at:held.at,fence:held.fence,...draft},deadline);
      if(!exact(result,["accepted"])||result.accepted!==true)throw Error("Media group append refused");
    },
    async prepareDeletion(tenant:string,object:string,owner:string,scalar:Uint8Array,signal?:AbortSignal):Promise<MediaDeletionIntent> {
      return withKey(scalar,signal,async(key,deadline)=>{
        if(!objectOK(object)||!isSeaPubkey(owner))throw Error("Invalid media deletion owner");
        const held=await request("delete-view",{object},deadline);
        const started=fetchedAt.get(held),elapsed=started===undefined?Number.NaN:clock()-started;
        if(!Number.isFinite(elapsed)||elapsed<0||elapsed>=4)throw new PrivateMediaConflict();
        const draft=parseMediaDeletionDraft(held,tenant,object,owner);
        const signed=signPrivateMediaDeletion(draft.claims,key,draft.ownerPub);
        deadline.throwIfAborted();
        return parseMediaDeletionIntent({tenant,object,owner,ownerPub:draft.ownerPub,at:draft.at,proof:signed.proof});
      });
    },
    async submitDeletion(input:MediaDeletionIntent,signal?:AbortSignal) {
      const intent=parseMediaDeletionIntent(input);
      const result=await request("delete",{object:intent.object,at:intent.at,proof:intent.proof},signal??new AbortController().signal);
      if(!exact(result,["accepted","command","cleanup"])||result.accepted!==true||!digest(result.command)||result.cleanup!=="pending")throw Error("Private media deletion refused");
      return Object.freeze({command:result.command,cleanup:"pending" as const});
    },
    async cleanup(object:string,command:string,signal?:AbortSignal) {
      if(!objectOK(object)||!digest(command))throw Error("Invalid media cleanup command");
      const result=await request("cleanup",{object},signal??new AbortController().signal);
      if(!exact(result,["accepted","command","cleanup"])||result.accepted!==true||result.command!==command||result.cleanup!=="complete")
        throw Error("Media cleanup unconfirmed");
      return Object.freeze({command,cleanup:"complete" as const});
    },
    async confirmAllocation(object: string, owner: string, signal: AbortSignal) {
      await view(object, owner, signal);
    },
    async prepareUploadGrant(object: string, owner: string, draft: unknown, scalar: Uint8Array, signal: AbortSignal) {
      const input = structuredClone(draft);
      return withKey(scalar, signal, async (key, deadline) => {
        const held = await view(object, owner, deadline), signed = signPrivateMediaGrant(input, key, held.key);
        if (signed.claims.object !== object || signed.claims.owner !== owner || signed.claims.accessor !== owner ||
            signed.claims.epoch !== 1 || signed.claims.grantRevision !== 1 || signed.claims.stated !== 1)
          throw Error("Invalid initial owner grant");
        return signed;
      });
    },
    async prepareUploadEpoch(object: string, owner: string, commitment: string, scalar: Uint8Array, signal: AbortSignal) {
      return withKey(scalar, signal, async (key, deadline) => {
        const held = await view(object, owner, deadline);
        const document = signPrivateMediaEpoch({ object, previousEpoch: 0, epoch: 1, deviceId: "s3rch-upload",
          keyCommitment: commitment, settleWindowMs: 3600000 }, held.snapshot, key, held.key);
        const revisionId = document.manifest.revisionId;
        const finalization = signPrivateMediaFinalization({ object, previousEpoch: 0, epoch: 1, revisionId,
          candidateRevisionIds: [revisionId], previousFinalizationId: "" }, key, held.key);
        const binding = (held.bindings as Record<string, {pub:string;epub:string}>)[owner];
        if (!isSeaEncryptionKey(binding.epub)) throw Error("Invalid owner encryption key");
        return { document, finalization, ownerPub: held.key, ownerEpub: binding.epub };
      });
    },
    /** Prepare only: retain these exact signatures before a later fenced write. */
    async prepareNextEpoch(object: string, owner: string, draft: unknown, scalar: Uint8Array, signal?: AbortSignal) {
      const input=structuredClone(draft);
      if(!exact(input,["deviceId","keyCommitment","settleWindowMs"]) || !objectOK(object) || !isSeaPubkey(owner))
        throw Error("Invalid next media epoch");
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await request("epoch-view",{object},deadline);current(held);
        if(!exact(held,["at","fence","snapshot","owner","ownerPub","previousEpoch","previousFinalizationId","bindings"]) ||
            held.owner!==owner || typeof held.ownerPub!=="string" || !isSeaPubkey(held.ownerPub) ||
            !Number.isSafeInteger(held.previousEpoch) || (held.previousEpoch as number)<1 ||
            (held.previousEpoch as number)>=Number.MAX_SAFE_INTEGER || !digest(held.previousFinalizationId))
          throw Error("Invalid protected epoch context");
        const previousEpoch=held.previousEpoch as number, epoch=previousEpoch+1;
        const document=signPrivateMediaEpoch({...input,object,previousEpoch,epoch},held.snapshot,key,held.ownerPub);
        const revisionId=document.manifest.revisionId;
        const finalization=signPrivateMediaFinalization({object,previousEpoch,epoch,revisionId,
          candidateRevisionIds:[revisionId],previousFinalizationId:held.previousFinalizationId},key,held.ownerPub);
        deadline.throwIfAborted();current(held);
        return {document,finalization,ownerPub:held.ownerPub};
      });
    },
    /** Prepare exact signatures only; persist them before publishing any grant. */
    async prepareShare(object:string,owner:string,reader:string,scalar:Uint8Array,signal?:AbortSignal) {
      if(!objectOK(object)||!isSeaPubkey(owner)||!isSeaPubkey(reader)||owner===reader)throw Error("Invalid media share target");
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await request("share-view",{object,reader},deadline);current(held);
        const plan=parseMediaSharePlan(held,object,owner,reader);
        const grants=plan.grants.map(draft=>signPrivateMediaGrant(draft,key,plan.ownerPub));
        deadline.throwIfAborted();current(held);
        return {...plan,grants};
      });
    },
    async prepareUnshare(object:string,owner:string,reader:string,scalar:Uint8Array,signal?:AbortSignal) {
      if(!objectOK(object)||!isSeaPubkey(owner)||!isSeaPubkey(reader)||owner===reader)throw Error("Invalid media share target");
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await request("unshare-view",{object,reader},deadline);current(held);
        const plan=parseMediaSharePlan(held,object,owner,reader,true);
        const grants=plan.grants.map(draft=>signPrivateMediaGrant(draft,key,plan.ownerPub));
        deadline.throwIfAborted();current(held);
        return {...plan,grants};
      });
    },
    async uploadState(object: string, operation: "grant" | "epoch" | "wrap", payload: unknown, signal: AbortSignal) {
      if (!objectOK(object)) throw Error("Invalid media upload");
      const result = await request("upload-state", { object, operation, payload }, signal);
      const started = fetchedAt.get(result), elapsed = started === undefined ? Number.NaN : clock() - started;
      if (!exact(result, ["at", "state"]) || !Number.isSafeInteger(result.at) || (result.at as number) < 0 ||
          !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= 4 ||
          !["absent", "applied", "conflict"].includes(result.state as string)) throw new PrivateMediaConflict();
      return result.state as "absent" | "applied" | "conflict";
    },
    async shareCheck(object: string, operation: "grant" | "epoch" | "wrap", payload: unknown, signal: AbortSignal) {
      if (!objectOK(object)) throw Error("Invalid media upload");
      const result = await request("share-check", { object, operation, payload }, signal);
      const started = fetchedAt.get(result), elapsed = started === undefined ? Number.NaN : clock() - started;
      if (!exact(result, ["at", "state", "fence"]) || !digest(result.fence) || !Number.isSafeInteger(result.at) || (result.at as number) < 0 ||
          !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= 4 ||
          !["absent", "applied", "conflict"].includes(result.state as string)) throw new PrivateMediaConflict();
      return result as {at:number;fence:string;state:"absent"|"applied"|"conflict"};
    },
    async commitShareIntent(object:string,held:Record<string,unknown>,operation:"grant"|"epoch",payload:unknown,signal:AbortSignal) {
      if(!objectOK(object)||held.state!=="absent")throw new PrivateMediaConflict();
      await mutate(object,held,operation,structuredClone(payload),signal);
    },
    async commitUploadIntent(object: string, owner: string, operation: "grant" | "epoch", payload: unknown, signal: AbortSignal) {
      const input = structuredClone(payload), held = await view(object, owner, signal);
      await mutate(object, held, operation, input, signal);
    },
    async allocate(input: UnverifiedObjectRecord, signal?: AbortSignal) {
      const parsed = parseForumObjectRecord(input);
      if (!parsed || !objectOK(parsed.record.object)) throw Error("Invalid media ownership record");
      const record = parsed.record, deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(10000)]);
      const result = await request("allocate", record, deadline);
      if (!exact(result, ["object", "accepted"]) || result.object !== record.object || result.accepted !== true)
        throw Error("Private media allocation refused");
      // Confirm the protected object view; a transport acknowledgement grants no reader access.
      await view(record.object, record.owner, deadline);
      return Object.freeze({ object: record.object });
    },
    async catalog(page: number, signal?: AbortSignal) {
      if (!isMediaCatalogPageNumber(page)) throw Error("Invalid media catalog request");
      const result = await request("catalog", {page}, signal ?? new AbortController().signal);
      const started = fetchedAt.get(result), elapsed = started === undefined ? Number.NaN : clock() - started;
      if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= 4) throw new PrivateMediaConflict();
      if (!exact(result, ["at", "objects", "nextPage", "principal"]) || typeof result.principal !== "string" || !isSeaPubkey(result.principal))
        throw Error("Invalid media catalog principal");
      const { principal, ...catalog } = result;
      return { ...parseMediaCatalogPage(catalog, page, principal), principal };
    },
    async cleanupCatalog(page: number, signal?: AbortSignal) {
      if (!isMediaCatalogPageNumber(page)) throw Error("Invalid media catalog request");
      const result = await request("cleanup-catalog", {page}, signal ?? new AbortController().signal);
      const started = fetchedAt.get(result), elapsed = started === undefined ? Number.NaN : clock() - started;
      if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= 4) throw new PrivateMediaConflict();
      if (!exact(result, ["at", "objects", "nextPage", "principal"]) || typeof result.principal !== "string" || !isSeaPubkey(result.principal))
        throw Error("Invalid media catalog principal");
      const { principal, ...catalog } = result;
      return { ...parseMediaCleanupPage(catalog, page, principal), principal };
    },
    async recipients(object: string, owner: string, signal?: AbortSignal) {
      const held=await view(object,owner,signal ?? new AbortController().signal);
      if(!exact(held.snapshot,["entries"]) || !Array.isArray(held.snapshot.entries) || held.snapshot.entries.length>64)
        throw Error("Invalid private media recipients");
      const recipients: string[]=[];
      for(const entry of held.snapshot.entries) {
        if(!exact(entry,["accessor","grantRevision","stated","from","until","scope","setId","hamState"]) ||
            typeof entry.accessor!=="string" || !isSeaPubkey(entry.accessor) || ![0,1].includes(entry.stated as number) ||
            entry.scope!=="direct" || entry.setId!=="" || entry.hamState!==0 || !Number.isSafeInteger(entry.grantRevision) ||
            (entry.grantRevision as number)<1 || !Number.isSafeInteger(entry.from) || (entry.from as number)<0 ||
            !Number.isSafeInteger(entry.until) || (entry.until as number)<=(entry.from as number)) throw Error("Invalid private media recipients");
        if(entry.stated===1)recipients.push(entry.accessor);
      }
      if(new Set(recipients).size!==recipients.length)throw Error("Invalid private media recipients");
      return recipients;
    },
    async cancel(object: string, reader: string, scalar: Uint8Array, signal?: AbortSignal) {
      if(!objectOK(object) || !isSeaPubkey(reader))throw Error("Invalid private media cancellation");
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await request("cancel-view",{object,reader},deadline);current(held);
        if(!exact(held,["at","fence","ownerPub","grant"]) || typeof held.ownerPub!=="string" || !isSeaPubkey(held.ownerPub))
          throw Error("Invalid private media cancellation draft");
        const signed=signPrivateMediaGrant(held.grant,key,held.ownerPub);
        if(signed.claims.object!==object || signed.claims.accessor!==reader || signed.claims.stated!==0 || signed.claims.grantRevision<2)
          throw Error("Private media cancellation binding mismatch");
        await mutate(object,held,"grant",signed,deadline);
      });
    },
    async grant(object: string, owner: string, draft: unknown, scalar: Uint8Array, signal?: AbortSignal) {
      const input=structuredClone(draft);
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await view(object,owner,deadline), signed=signPrivateMediaGrant(input,key,held.key);
        if(signed.claims.object!==object || signed.claims.owner!==owner)throw Error("Private media grant binding mismatch");
        await mutate(object,held,"grant",signed,deadline);
      });
    },
    /** First candidate only, from the same protected snapshot used to sign its
     * finalization. This does not settle the epoch or authorize delivery. */
    async initialEpoch(object: string, owner: string, draft: unknown, scalar: Uint8Array, signal?: AbortSignal) {
      const input = structuredClone(draft);
      if (!exact(input, ["deviceId", "keyCommitment", "settleWindowMs"])) throw Error("Invalid initial media epoch");
      return withKey(scalar, signal, async (key, deadline) => {
        const held = await view(object, owner, deadline);
        const document = signPrivateMediaEpoch({ ...input, object, previousEpoch: 0, epoch: 1 }, held.snapshot, key, held.key);
        const revisionId = document.manifest.revisionId;
        const finalization = signPrivateMediaFinalization({ object, previousEpoch: 0, epoch: 1, revisionId,
          candidateRevisionIds: [revisionId], previousFinalizationId: "" }, key, held.key);
        await mutate(object, held, "epoch", { document, finalization }, deadline);
        return { object, epoch: 1, revisionId };
      });
    },
    async epoch(object: string, owner: string, draft: unknown, finalizationDraft: unknown,
      scalar: Uint8Array, signal?: AbortSignal) {
      const input=structuredClone(draft), finalInput=structuredClone(finalizationDraft);
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await view(object,owner,deadline),document=signPrivateMediaEpoch(input,held.snapshot,key,held.key);
        if(document.manifest.object!==object)throw Error("Private media epoch binding mismatch");
        const m=document.manifest;
        const finalization=signPrivateMediaFinalization(finalInput,key,held.key);
        if(finalization.object!==object || finalization.epoch!==m.epoch || finalization.previousEpoch!==m.previousEpoch ||
            finalization.revisionId!==m.revisionId)throw Error("Private media finalization binding mismatch");
        await mutate(object,held,"epoch",{document,finalization},deadline);
        return {object,epoch:m.epoch,revisionId:m.revisionId};
      });
    },
    async status(object: string, reader: string, scalar: Uint8Array, signal?: AbortSignal) {
      if(!objectOK(object) || !isSeaPubkey(reader))throw Error("Invalid private media status request");
      return withKey(scalar,signal,async(key,deadline)=>{
        const held=await request("status-view",{object,reader},deadline);current(held);
        if(!exact(held,["at","fence","ownerPub","status"]) || typeof held.ownerPub!=="string" || !isSeaPubkey(held.ownerPub))throw Error("Invalid private media status view");
        const signed=signPrivateMediaStatus(held.status,key,held.ownerPub as string);
        if(signed.object!==object || signed.accessor!==reader || signed.signedAt!==(held.at as number)*1000)throw Error("Private media status binding mismatch");
        await mutate(object,held,"status",signed,deadline);
      });
    },
    publishWrap(object:string,owner:string,reader:string,wrap:ItemReaderWrap,reference:MediaCiphertextReference,signal?:AbortSignal) {
      return publish(object,owner,reader,wrap,reference,signal);
    },
    publishShareWrap(object:string,owner:string,reader:string,wrap:ItemReaderWrap,reference:MediaCiphertextReference,signal:AbortSignal) {
      return publish(object,owner,reader,wrap,reference,signal,true);
    },
  });
}
