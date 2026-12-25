'use client';
import {RecoveryRotation} from './RecoveryRotation';
import {encodePassphrase,RecoveryWeakPassphraseError} from 'sociacl-ids/recovery';
import {readBoundedIdentityJson} from '@/lib/identity/bounded-json';
import {useEffect,useState,useRef} from 'react';
import {WalletDeviceTransfer} from './WalletDeviceTransfer';
import {ReceiverFlow,SenderFlow} from 'sea-device-link-ui';
import 'sea-device-link-ui/styles.css';
import { readLogin, serviceRequest, startLogin } from "@/lib/identity/browser-login";
import {createDeviceClient,readDeviceSession,type DeviceSession} from '@/lib/identity/device-client';
import {restoredKeyringRecords,type RestoredKeyringRecord} from '@/lib/identity/restored-keyring-storage';
import {deviceRecords,type DeviceRecord} from '@/lib/identity/device-storage';
import {subscribeUnlockedMeshPair} from '@/lib/identity/unlocked-mesh';
import {identitySessionChanged} from './useIdentitySession';
export function DeviceTransfer(){
 const [loginRequired,setLoginRequired]=useState(false);
 const [session,setSession]=useState<DeviceSession>(),[generation,setGeneration]=useState(0),[failed,setFailed]=useState(false);
 useEffect(()=>{
  const abort=new AbortController();setSession(undefined);setFailed(false);
  setLoginRequired(false);
  void readLogin().then(async login=>{
    if(abort.signal.aborted)return;
    if(!login){setLoginRequired(true);return;}
    const config=await readDeviceSession(abort.signal);
    if(!abort.signal.aborted)setSession(config);
  }).catch(()=>{if(!abort.signal.aborted)setFailed(true);});
  return ()=>abort.abort();
 },[generation]);
 useEffect(()=>{
  const change=()=>setGeneration(v=>v+1),off=subscribeUnlockedMeshPair(change);
  const storage=(e:StorageEvent)=>{if(e.key==='s3rch-session-changed')change();};
  window.addEventListener('s3rch-session-changed',change);window.addEventListener('storage',storage);
  return ()=>{off();window.removeEventListener('s3rch-session-changed',change);window.removeEventListener('storage',storage);};
 },[]);
 useEffect(()=>{if(!session?.expiresAt)return;const t=setTimeout(()=>setGeneration(v=>v+1),Math.max(0,session.expiresAt-Date.now()));return ()=>clearTimeout(t);},[session]);
 if(session?.wallet)return <WalletDeviceTransfer scope={session.scope}/>;
 return <div className="space-y-4 py-4"><p>Transfer your existing identity to a device you control. Confirm the full comparison on both devices. Your source identity stays on its device.</p>
  {failed?<p role="alert">Device transfer is unavailable. The application needs its configured identity services.</p>:!session&&!loginRequired?<p role="status">Checking authorization…</p>:!session?.authorized?<div><p>Authorize device transfer with your existing account on each device. This does not link or merge accounts.</p><button type="button" onClick={() => void startLogin()}>Authorize device transfer</button></div>:<Session key={generation} session={session} onCancel={()=>setGeneration(v=>v+1)}/>}
 </div>;
}
function Session({session,onCancel}:{session:DeviceSession;onCancel:()=>void}){
 const [client,setClient]=useState<ReturnType<typeof createDeviceClient>>(),[records,setRecords]=useState<DeviceRecord[]>([]),[restored,setRestored]=useState<RestoredKeyringRecord[]>([]),[restoreFile,setRestoreFile]=useState<File|null>(null),[recoveryFile,setRecoveryFile]=useState<File|null>(null),[mode,setMode]=useState<'sender'|'receiver'|'restore'|'recovery'|'backup'>('receiver'),[status,setStatus]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{
  let active=true;const refresh=()=>{void Promise.all([deviceRecords(),restoredKeyringRecords()]).then(([r,s])=>{if(active){setRecords(r);setRestored(s);}}).catch(()=>{if(active)setStatus('Local identity storage is unavailable.');});};
  const value=createDeviceClient(session,location.origin,refresh);setClient(value);refresh();
  return ()=>{active=false;value.dispose();};
 },[session]);
 const [review,setReview]=useState<{details:string;decide:(approved:boolean)=>void}>();
 const reviewRef=useRef<((approved:boolean)=>void)|undefined>(undefined);
 useEffect(()=>()=>reviewRef.current?.(false),[]);
 function approveForumRows(details:string){
  return new Promise<boolean>(resolve=>{
   reviewRef.current=resolve;
   setReview({details,decide:approved=>{reviewRef.current=undefined;setReview(undefined);resolve(approved);}});
  });
 }
 const recoveryPassphrase=useRef<HTMLInputElement>(null),newPassphrase=useRef<HTMLInputElement>(null),confirmPassphrase=useRef<HTMLInputElement>(null),accountHandle=useRef<HTMLInputElement>(null);
 const [download,setDownload]=useState<string>();
 const recoveryCopy=useRef<Uint8Array|undefined>(undefined);
 useEffect(()=>()=>{recoveryCopy.current?.fill(0);recoveryCopy.current=undefined;},[]);
 useEffect(()=>()=>{if(download)URL.revokeObjectURL(download);},[download]);
 const linkedAbort=useRef(new AbortController());
 useEffect(()=>{const abort=new AbortController();linkedAbort.current=abort;return ()=>abort.abort();},[]);
 async function linked(action:'start'|'finish'|'cancel'){
  const signal=linkedAbort.current.signal;signal.throwIfAborted();
  const response=await serviceRequest(process.env.NEXT_PUBLIC_LINKED_URL, 'linked-oidc-'+action,{method:'POST',credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',signal,headers:{'Content-Type':'application/json','X-Device-Context':session.context??''},body:'{}'});
  if(!response.ok)throw Error();const value=await readBoundedIdentityJson(response,16384,signal);signal.throwIfAborted();
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value as Record<string,unknown>;
 }
 async function work(fn:()=>Promise<string>){setBusy(true);setStatus('');try{setStatus(await fn());}catch(error){if(error instanceof RecoveryWeakPassphraseError){setStatus('Choose a stronger recovery passphrase. '+error.warning);return;}setStatus('Unable to finish. Saved identities are preserved. Check authorization and local protection before retrying.');}finally{setBusy(false);}}
 return <div className="space-y-4"><p>Transfer authorization expires after five minutes. Reauthorize to continue with a saved identity.</p>
  <div className="flex gap-4"><button disabled={busy||mode==='receiver'} onClick={()=>setMode('receiver')}>Receive existing identity</button><button disabled={busy||mode==='sender'} onClick={()=>setMode('sender')}>Send from this device</button><button disabled={busy||mode==='restore'} onClick={()=>setMode('restore')}>Restore existing keyring</button><button disabled={busy||mode==='recovery'} onClick={()=>setMode('recovery')}>Open encrypted recovery copy</button><button disabled={busy||mode==='backup'} onClick={()=>setMode('backup')}>Create encrypted recovery copy</button></div>
  {session.linkedOidcEnabled&&<section><h2>Sign in through your linked account</h2>
   <p>Verify the existing account with its provider, then complete sign-in here. This does not create or replace an identity.</p>
   <button disabled={busy} onClick={()=>void work(async()=>{const value=await linked('start');if(typeof value.authorizationUrl!=='string'||!value.authorizationUrl.startsWith('https://'))throw Error();window.location.assign(value.authorizationUrl);return 'Continue with your account provider.';})}>Verify linked account for sign-in</button>{' '}
   <button disabled={busy} onClick={()=>void work(async()=>{const value=await linked('finish');if(value.ok!==true)throw Error();identitySessionChanged();return 'Signed in through the existing linked account.';})}>Complete linked account sign-in</button>{' '}
   <button disabled={busy} onClick={()=>void work(async()=>{const value=await linked('cancel');return value.status==='cancelled'?'Linked account attempt cancelled.':'Local attempt cleared. Remote cancellation could not be confirmed; the original attempt will expire.';})}>Cancel linked account attempt</button>
  </section>}
  {client&&mode==='receiver'&&<ReceiverFlow adapters={client.adapters} help="Use a PRF-capable passkey on this device. Import preserves the complete keyring; sign-in is a separate step below."/>}
  {client&&mode==='sender'&&<><p>Unlock your existing identity first. Previously received complete identities can be unlocked here with their passkey. Older pair-only storage needs its complete SociACL keyring JSON export; missing historical keys cannot be recreated.</p>
   <label>Load complete local keyring JSON export <input type="file" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;void work(async()=>{if(file.size>524288)throw Error();const bytes=new Uint8Array(await file.arrayBuffer());try{await client.selectCompleteSource(bytes);return 'Complete source keyring validated for this identity.';}finally{bytes.fill(0);}});}}/></label>
   <SenderFlow adapters={client.adapters}/></>}
  {client&&mode==='restore'&&<section><h2>Restore your existing complete keyring</h2>
   <p>Select your complete keyring export and create a passkey to protect it on this device. Keep the original export until you have verified the saved identity. Another local identity will not be replaced.</p>
   <label>Existing complete keyring export <input type="file" disabled={busy} onChange={e=>{setRestoreFile(e.target.files?.[0]??null);e.target.value='';}}/></label>
   <button disabled={busy||!restoreFile} onClick={()=>void work(async()=>{
    const selected=restoreFile;setRestoreFile(null);if(!selected||selected.size>524288)throw Error();
    const bytes=new Uint8Array(await selected.arrayBuffer());
    try{const outcome=await client.restoreCompleteSource(bytes);return outcome==='stored'?'Existing keyring saved with local passkey protection. Unlock the saved copy below to verify it and sign in.':'A matching saved copy already exists. Unlock it below to verify the earlier write; it was not replaced.';}finally{bytes.fill(0);}
   })}>Protect and restore existing identity</button>
  </section>}
  {client&&mode==='recovery'&&<section><h2>Open your encrypted recovery copy</h2>
   <p>Use the passphrase that protected this copy. It is opened on this device. A passkey protects the restored keyring locally; signing in remains a separate step.</p>
   {session.recoveryStoreEnabled&&<button disabled={busy} onClick={()=>void work(async()=>{
    const bytes=await client.fetchEncryptedCopy();
    try{setRecoveryFile(new File([new Uint8Array(bytes)],'stored-recovery.json',{type:'application/json'}));return 'Stored encrypted copy loaded. Enter its passphrase to verify and restore it on this device.';}finally{bytes.fill(0);}
   })}>Use stored recovery copy</button>}
   {session.recoveryStoreEnabled&&session.recoveryRotationEnabled&&<div>
    <p>If rotation was interrupted after publishing new keys, load its pending encrypted copy. It can be restored only when authenticated history confirms those keys are current. Loading does not publish a rotation or replace a backup.</p>
    <button disabled={busy} onClick={()=>void work(async()=>{
     const bytes=await client.fetchEncryptedCopy('pending');
     try{setRecoveryFile(new File([new Uint8Array(bytes)],'pending-recovery.json',{type:'application/json'}));return 'Pending encrypted copy loaded. Enter its passphrase; restoration still requires confirmed current keys.';}finally{bytes.fill(0);}
    })}>Use pending rotation recovery copy</button>
   </div>}
   <label>Encrypted recovery file <input type="file" disabled={busy} onChange={e=>{setRecoveryFile(e.target.files?.[0]??null);e.target.value='';}}/></label>
   <label>Recovery passphrase <input ref={recoveryPassphrase} type="password" autoComplete="off" disabled={busy}/></label>
   <button disabled={busy||!recoveryFile} onClick={()=>void work(async()=>{
    const selected=recoveryFile;setRecoveryFile(null);const field=recoveryPassphrase.current;
    let passphrase:Uint8Array|undefined,bytes:Uint8Array|undefined;
    try{
     if(!field)throw Error();const value=field.value;field.value='';passphrase=encodePassphrase(value);
     if(!selected||selected.size>710000)throw Error();bytes=new Uint8Array(await selected.arrayBuffer());
     const outcome=await client.restoreEncryptedSource(bytes,passphrase);
     return outcome==='stored'?'Encrypted recovery copy restored with local passkey protection. Unlock it below to verify and sign in.':'A matching saved copy already exists. Unlock it below; no new passkey was created.';
    }finally{if(field)field.value='';passphrase?.fill(0);bytes?.fill(0);}
   })}>Open and protect recovery copy</button>
   {session.recoveryRotationEnabled&&restored.length===1&&<div>
    <p>If this browser still holds your previous restored keys, explicitly replace them with the next confirmed rotation from your encrypted file. Your prior local copy is preserved if current history or storage has changed.</p>
    <button disabled={busy||!recoveryFile} onClick={()=>void work(async()=>{
     const selected=recoveryFile,previous=structuredClone(restored[0]);setRecoveryFile(null);const field=recoveryPassphrase.current;
     let phrase:Uint8Array|undefined,bytes:Uint8Array|undefined;
     try{
      if(!field)throw Error();const value=field.value;field.value='';phrase=encodePassphrase(value);
      if(!selected||selected.size>710000)throw Error();bytes=new Uint8Array(await selected.arrayBuffer());
      const result=await client.replaceRotatedEncryptedSource(bytes,phrase,previous);
      return result==='stored'?'Confirmed rotated keys are protected on this device. Unlock them below to sign in.':'These exact rotated keys are already protected on this device.';
     }finally{if(field)field.value='';phrase?.fill(0);bytes?.fill(0);}
    })}>Replace restored keys with confirmed rotation</button>
   </div>}
   {session.recoveryStoreEnabled&&session.recoveryRotationEnabled&&<div>
    {review&&<section aria-label="Review forum permissions">
     <h3>Review permissions from the retired key</h3>
     <p>A lost or compromised key may have granted access to someone else. Check every recipient, group, permission and cancellation before signing with your new key.</p>
     <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all">{review.details}</pre>
     <button type="button" onClick={()=>review.decide(false)}>Cancel and keep backup pending</button>
     <button type="button" onClick={()=>review.decide(true)}>Approve and sign these forum permissions</button>
    </section>}
    <p>Sign in with the confirmed new keys, then select the pending file again. This re-signs forum permissions before making the backup current. Retry with the same file if interrupted. This replaces the previous stored backup and clears the pending slot. Keep your downloaded copy.</p>
    <button disabled={busy||!recoveryFile} onClick={()=>void work(async()=>{
     const selected=recoveryFile;setRecoveryFile(null);let bytes:Uint8Array|undefined;
     try{
      if(!selected||selected.size>710000)throw Error();bytes=new Uint8Array(await selected.arrayBuffer());
      const result=await client.commitEncryptedCopy(bytes,approveForumRows);
      return result==='committed'?'Pending recovery copy is now current and has been read back successfully.':'This exact recovery copy is already current; the pending slot is clear.';
     }finally{bytes?.fill(0);}
    })}>Make pending recovery copy current</button>
   </div>}
  </section>}
  {client&&mode==='backup'&&<section><h2>Create an encrypted recovery copy</h2>
   <p>Unlock the complete identity saved on this device, or load its complete export under “Send from this device”. Choose a strong new passphrase and store it separately from the downloaded file. This creates a local copy; your keys and existing copies stay valid.</p>
   <label>Account handle (if you use one) <input ref={accountHandle} maxLength={255} autoComplete="off" disabled={busy}/></label>
   <label>New recovery passphrase <input ref={newPassphrase} type="password" autoComplete="new-password" disabled={busy}/></label>
   <label>Confirm recovery passphrase <input ref={confirmPassphrase} type="password" autoComplete="new-password" disabled={busy}/></label>
   <button disabled={busy} onClick={()=>void work(async()=>{
    setDownload(undefined);recoveryCopy.current?.fill(0);recoveryCopy.current=undefined;let phrase:Uint8Array|undefined,confirmation:Uint8Array|undefined,bytes:Uint8Array|undefined;
    const first=newPassphrase.current,second=confirmPassphrase.current;
    try{
     if(!first||!second)throw Error();const a=first.value,b=second.value;first.value='';second.value='';
     phrase=encodePassphrase(a);confirmation=encodePassphrase(b);
     if(!phrase.length||phrase.length!==confirmation.length||!phrase.every((value,index)=>value===confirmation![index]))return 'Passphrases did not match. Enter both again.';
     bytes=await client.prepareEncryptedCopy(phrase,accountHandle.current?.value??'');
     recoveryCopy.current=new Uint8Array(bytes);
     setDownload(URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/json'})));
     return 'Encrypted copy prepared. Download it and verify it using “Open encrypted recovery copy” before relying on it.';
    }finally{if(first)first.value='';if(second)second.value='';phrase?.fill(0);confirmation?.fill(0);bytes?.fill(0);}
   })}>Prepare encrypted recovery file</button>
   {download&&<a href={download} download="s3rch-recovery.json">Download encrypted recovery file</a>}
   {download&&session.recoveryStoreEnabled&&<div><p>Saving replaces the server's current recovery copy with this encrypted file. Keep the downloaded copy until you have verified recovery.</p>
    <button disabled={busy} onClick={()=>void work(async()=>{
     if(!recoveryCopy.current)throw Error();const result=await client.saveEncryptedCopy(recoveryCopy.current);
     return result==='stored'?'Encrypted recovery copy saved and read back successfully. Your account keys were not rotated.':'This exact encrypted copy is already stored and has been verified. No second write was made.';
    })}>Save and verify stored recovery copy</button>
   </div>}
  </section>}
  {restored.map(record=><section key={record.address}><h2>Restored identity</h2><p className="break-all">{record.identity.principal}</p>
   <p>The protected copy is saved locally. Unlock verifies current authority again before sign-in.</p>
   <button disabled={busy||!client} onClick={()=>void work(async()=>{const ok=await client!.signInRestored(record);if(ok){identitySessionChanged();return 'Signed in with the restored existing identity.';}return 'Restored identity is preserved; sign-in failed. Retry without restoring again.';})}>Unlock restored identity and sign in</button>
  </section>)}
  {records.map(record=><section key={record.address}><h2>Saved identity</h2><p className="break-all">{record.principal}</p><p>Import is saved locally. Signing in does not copy source sessions or grant memberships.</p>
   <button disabled={busy||!client} onClick={()=>void work(async()=>{await client!.resume(record);return 'Saved completion acknowledged. No identity was imported again.';})}>Retry saved acknowledgement</button>{' '}
   <button disabled={busy||!client} onClick={()=>void work(async()=>{const ok=await client!.signIn(record);if(ok){identitySessionChanged();return 'Signed in with the saved identity.';}return 'Identity saved; sign-in failed. Retry sign-in without importing again.';})}>Unlock saved identity and sign in</button>
  </section>)}
  {client&&session.recoveryRotationEnabled&&session.recoveryStoreEnabled&&restored.length===1&&<RecoveryRotation client={client} previous={restored[0]} onBusy={setBusy}/>}
  {busy&&<button onClick={()=>{client?.dispose();recoveryCopy.current?.fill(0);recoveryCopy.current=undefined;setDownload(undefined);if(newPassphrase.current)newPassphrase.current.value='';if(confirmPassphrase.current)confirmPassphrase.current.value='';setRestoreFile(null);setRecoveryFile(null);if(recoveryPassphrase.current)recoveryPassphrase.current.value='';onCancel();}}>Cancel current identity operation</button>}
  {status&&<p role="status">{status}</p>}
 </div>;
}
