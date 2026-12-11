// Isolated grant UI/inbox regression; no deployed session or shared Gun peer.
import { writeNightlyCaseResults } from "./nightly-case-results.mjs";
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright-core";
const names = ["wallet-recipient-refused", "sea-grant-view", "linked-principal-continuity", "wallet-only-viewer-refused", "sea-grant-revoke"];
const cases = names.map(name => ({ name, status: "blocked" }));
const report = status => {
  const result = writeNightlyCaseResults({ suite: "sea-grants", expectedCases: names, cases });
  console.log(JSON.stringify({ status: status === "failed" ? "failed" : result.status, cases: result.cases }));
};
if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "schedule") {
  report("blocked"); process.exit(1);
}
async function runCase(name, exercise) {
  const row = cases.find(row => row.name === name);
  try { await exercise(); row.status = "passed"; }
  catch { row.status = "failed"; throw Error("sea-grants-browser-case-failed"); }
}
async function main() {
const fixtureKey = (curve, width) => {
  const key = createECDH(curve);
  key.generateKeys();
  const pub = key.getPublicKey();
  const scalar = key.getPrivateKey();
  return {
    pub: `${pub.subarray(1, width + 1).toString("base64url")}.${pub.subarray(width + 1).toString("base64url")}`,
    priv: Buffer.concat([Buffer.alloc(width - scalar.length), scalar]).toString("base64url"),
  };
};
const signature = fixtureKey("secp384r1", 48), encryption = fixtureKey("prime256v1", 32);
const ownerPair = { ...signature, epub: encryption.pub, epriv: encryption.priv };
const owner = ownerPair.pub, accessor = fixtureKey("secp384r1", 48).pub;
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
import React, {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PostSeeGrantControls} from './components/PostSeeGrantControls';
import {SeeAclProvider,useSeeAcl} from './components/SeeAclProvider';
import {GunPeerProvider,useGunPeer} from './components/GunPeerProvider';
import {composeNativePost,admitNativePost} from './lib/compose';
import {acceptPersistedGrantDelivery, createGrantInboxReader} from './lib/grant-delivery';
import {forgetUnlockedMeshPair, rememberUnlockedMeshPair} from './lib/identity/unlocked-mesh';
import {createMemorySeeAcl} from './lib/identity/see-acl';
import {checkSee,itemSoul} from './lib/identity/check';
import {itemsForTab} from './lib/feed-tabs';
const owner=${JSON.stringify(owner)}, accessor=${JSON.stringify(accessor)};
const unlock = () => rememberUnlockedMeshPair(owner, ${JSON.stringify(ownerPair)});
unlock();
const item=composeNativePost({address:owner,body:'Private SEA grant fixture',entropy:'abcd',nowSeconds:Math.floor(Date.now()/1000)});
let lastDelivery=null; const accessorAcl=createMemorySeeAcl();
function ref(path=[]) {return {get:key=>ref([...path,key]),put:data=>{
 if(path[0]==='s3rch'&&path[1]==='granted') {lastDelivery={data,kind:path[3],key:path[4]};window.dispatchEvent(new Event('fixture-inbox'));}
 return ref(path);
}};}
const gun=ref();
function App(){
 const see=useSeeAcl(),peer=useGunPeer();const [ready,setReady]=useState(false),[viewer,setViewer]=useState('sea'),[rows,setRows]=useState([]);
 useEffect(()=>{peer.register(gun);return()=>peer.register(null)},[peer.register]);
 useEffect(()=>{if(see.ready){admitNativePost(see.acl,item,owner);setReady(true)}},[see.ready]);
 useEffect(()=>{
   const pending = new AbortController(), readEvidence = createGrantInboxReader(pending.signal);
   async function receive(){
     const principal=viewer==='wallet'?'0x'+'a'.repeat(40):accessor;
     const evidence=lastDelivery?await readEvidence(lastDelivery.data,principal,lastDelivery.kind,lastDelivery.key):null;
     if(pending.signal.aborted) return;
     const now=Math.floor(Date.now()/1000);
     const result=evidence?await acceptPersistedGrantDelivery(accessorAcl,evidence.node,principal,now,evidence.transport,pending.signal):null;
     if(pending.signal.aborted) return;
     if(!result||'denied' in result||'retracted' in result){setRows([]);return;}
     const allowed=checkSee(accessorAcl,itemSoul(item.id),principal,now).allowed;
     setRows(allowed&&'item' in result?itemsForTab('granted',[],[],[],[result.item]):[]);
   }
   void receive(); window.addEventListener('fixture-inbox',receive);
   return()=>{ pending.abort(); window.removeEventListener('fixture-inbox',receive); };
 },[viewer]);
 return <><h1>Isolated SEA grants</h1>{ready&&<PostSeeGrantControls address={owner} item={item}/>}
 <button onClick={()=>setViewer('sea')}>SEA login</button><button onClick={()=>setViewer('linked')}>Other linked login</button><button onClick={()=>setViewer('wallet')}>Wallet only</button>
 <button onClick={()=>forgetUnlockedMeshPair(owner)}>Lock signing key</button><button onClick={unlock}>Unlock signing key</button>
 <section aria-label="Granted inbox">{rows.map(row=><p key={row.id}>{row.body}</p>)}</section></>;
}
createRoot(document.getElementById('root')).render(<SeeAclProvider><GunPeerProvider><App/></GunPeerProvider></SeeAclProvider>);
` }, logLevel: "silent", bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic" });
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/api/identity/grant-key") {
    if (url.searchParams.get("principal") !== owner) { res.writeHead(404); res.end(); return; }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ currentKey: owner }));
  } else if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); res.end(bundle.outputFiles[0].contents); }
  else { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><div id="root"></div><script src="/fixture.js"></script>'); }
});
let browser;
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true }); const page = await browser.newPage();
  const errors = [], external = [];
  page.on("pageerror", () => errors.push(true));
  page.on("request", request => { if (!request.url().startsWith(origin + "/")) external.push(true); });
  await page.goto(origin);
  const delivered = page.getByRole("region", { name: "Granted inbox" }).getByText("Private SEA grant fixture", { exact: true });
  await runCase("wallet-recipient-refused", async () => {
    await page.getByPlaceholder("Recipient SEA public key").fill("0x" + "a".repeat(40));
    await page.getByRole("button", { name: "Grant see", exact: true }).click();
    await page.getByText("Enter a SEA public key.", { exact: true }).waitFor();
  });
  await runCase("sea-grant-view", async () => {
    await page.getByPlaceholder("Recipient SEA public key").fill(accessor);
    await page.getByRole("button", { name: "Grant see", exact: true }).click();
    await delivered.waitFor();
  });
  await runCase("linked-principal-continuity", async () => {
    await page.getByRole("button", { name: "Other linked login", exact: true }).click(); await delivered.waitFor();
  });
  await runCase("wallet-only-viewer-refused", async () => {
    await page.getByRole("button", { name: "Wallet only", exact: true }).click(); await delivered.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "SEA login", exact: true }).click(); await delivered.waitFor();
  });
  await runCase("sea-grant-revoke", async () => {
    const revoke = page.getByRole("button", { name: "Revoke", exact: true });
    await page.getByRole("button", { name: "Lock signing key", exact: true }).click();
    await revoke.click();
    await page.getByText("Reconnect your saved identity and retry the revocation.", { exact: true }).waitFor();
    await delivered.waitFor();
    await page.getByRole("button", { name: "Unlock signing key", exact: true }).click();
    await revoke.click(); await delivered.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Other linked login", exact: true }).click();
    assert.equal(await delivered.count(), 0); assert.equal(errors.length, 0); assert.equal(external.length, 0);
  });
  report("passed");
} catch { report("failed"); process.exitCode = 1; } finally {
  await browser?.close(); await new Promise(resolve => server.close(resolve));
}

}
await main().catch(() => { report("failed"); process.exitCode = 1; });
