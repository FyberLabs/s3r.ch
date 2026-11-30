import { createTestForumAuthority } from "../lib/identity/forum-authority.test-helpers";
import assert from "node:assert/strict";
import { writeNightlyCaseResults } from "./nightly-case-results.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { createBotStatementAdmission } from "../lib/forum-bot-statement-admission";
import { FORUM_AUTHORITY_CONFIG } from "../lib/identity/forum-authority";
import { parseForumAuthority } from "../lib/identity/forum-authority-records";
import { signForumAuthorityRow } from "../lib/identity/forum-authority-sign";
import { seaToPrincipalKey } from "../lib/identity/forum-check";
import type { SeaPair } from "../lib/identity/sea";
if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "schedule") throw Error("Room browser scenario runs only in the scheduled nightly batch");
const caseNames = ["room-create-share", "writer-to-owner", "forged-author", "forged-id", "unsigned", "owner-to-writer", "parent-revocation"] as const;
const outcomes = new Map<string, "pass" | "fail" | "blocked">();
function report(name: string, result: "pass" | "fail" | "blocked", blockedBy?: string[]) {
  outcomes.set(name, result);
  console.log(JSON.stringify({ scenario: "signed-room-chat", case: name, result, ...(blockedBy ? { blockedBy } : {}) }));
}
async function runCase(name: string, requires: string[], perform: () => Promise<void>) {
  const blockedBy = requires.filter(dependency => outcomes.get(dependency) !== "pass");
  if (blockedBy.length) { report(name, "blocked", blockedBy); return; }
  try { await perform(); report(name, "pass"); } catch { report(name, "fail"); }
}
async function main() {
const sea = createRequire(import.meta.url)("gun/sea") as { pair(): Promise<SeaPair> };
const [owner, writer] = await Promise.all([sea.pair(), sea.pair()]);
const at = 1700000060, config = FORUM_AUTHORITY_CONFIG;
const squad = { owner: owner.pub, forumId: `forum_${seaToPrincipalKey(owner.pub)}_${"a".repeat(32)}`, label: "Browser fixture" };
const sign = (kind: "object" | "see" | "post", fields: Record<string, unknown>) => {
  const row = { ...fields, issuedAt: at - 10, sig: "pending" }, parsed = parseForumAuthority(kind, row)!;
  const secret = Buffer.from(owner.priv, "base64url");
  row.sig = signForumAuthorityRow(kind, row, secret, owner.pub);
  return { kind, soul: parsed.soul, record: row };
};
const rows = [sign("object", { object: squad.forumId, owner: owner.pub }), ...(["see", "post"] as const).map(kind => sign(kind,
  { object: squad.forumId, owner: owner.pub, accessor: writer.pub, stated: 1, from: at - 20, until: at + 1000, hamState: 1 }))];
const snapshot = () => ({ completeThrough: at, rows: revoked ? [...rows, sign("see", { object: squad.forumId, owner: owner.pub, accessor: writer.pub, stated: 0, from: at - 20, until: at + 1000, hamState: 2 })] : rows, history: { completeThrough: at, links: [], accounts: [owner, writer].map(pair =>
  ({ principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [] })) } });
let revision = 0, posts = 0, revoked = false;
const service = createBotStatementAdmission({ origin: "https://fixture.example.test", config, clock: () => at,
  objectKind: "room", authenticate: async () => ({ key: writer.pub }), source: { read: async () => ({ snapshot: snapshot(), fence: String(revision) }),
    append: async (fence, additions, guard) => { guard(); if (fence !== String(revision)) return false; rows.push(...additions as typeof rows); revision++; return true; } } });
const bundle = await build({ stdin: { contents: `
import {admitBrowserRoom} from './lib/room-authority-browser';
import {createHttpForumAuthorityReader} from './lib/forum-authority-http';
import {createBrowserForumAuthority} from './lib/identity/forum-authority-browser';
import {createRoomChatAdmission} from './lib/room-chat-admission';
import {encodeKey} from './lib/identity/check';
window.initialize = async fixture => {
 const {pair,squad,config,item,at} = fixture;
 const read=createHttpForumAuthorityReader({endpoint:'/authority',squad});
 const authority=createBrowserForumAuthority(config,()=>at);
 const refresh=async()=>authority.refresh(await read(at,new AbortController().signal),at);
 if(fixture.create) await admitBrowserRoom({pair,squad,config,item,share:true,endpoint:'/statement',read,fetch,signal:new AbortController().signal,clock:()=>at});
 await refresh();
 const admission=createRoomChatAdmission({graph:authority.graph,parent:squad.forumId,readerKey:()=>pair.pub,clock:()=>at});
 window.send=body=>admission.compose(item.id,body,()=>pair);
 window.receive=async row=>{
  await refresh();
  const received=await admission.receive(row,item.id,encodeKey(row.id));
  return received ? {author:received.author,body:received.body} : null;
 };
};`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, platform: "browser", format: "iife", external: ["node:module", "crypto", "@peculiar/webcrypto"] });
const server = createServer(async (req, res) => {
  try {
    if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); res.end(bundle.outputFiles[0].contents); return; }
    if (req.method === "POST") {
      const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); const body = Buffer.concat(chunks).toString();
      assert.ok(!body.includes(writer.priv));
      if (req.url === "/authority") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ version: 1, forumId: squad.forumId, owner: squad.owner, evaluatedAt: at, snapshot: snapshot() })); return; }
      if (req.url === "/statement") { posts++; const result = await service(new Request("https://fixture.example.test/statement", { method: "POST", headers: { Origin: "https://fixture.example.test", "Content-Type": "application/json" }, body })); res.writeHead(result.status, { "Content-Type": "application/json" }); res.end(await result.text()); return; }
    }
    res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><script src="/fixture.js"></script>');
  } catch { res.writeHead(500); res.end(); }
});
let browser;
try {
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  browser = await chromium.launch({ headless: true });
  const first = await browser.newPage(), second = await browser.newPage();
  const errors: string[] = []; for (const page of [first,second]) page.on("pageerror", error => errors.push(error.message));
  const url = `http://127.0.0.1:${address.port}`;
  await Promise.all([first.goto(url),second.goto(url)]);
  const item = {id:`room_${seaToPrincipalKey(writer.pub)}_${"b".repeat(32)}`,author:writer.pub,ts:at};
  let row: any, reply: any;
  await runCase("room-create-share", [], async () => {
    await first.evaluate(f => (window as any).initialize(f), {pair:writer,squad,config,item,at,create:true});
    await second.evaluate(f => (window as any).initialize(f), {pair:owner,squad,config,item,at,create:false});
    assert.equal(posts,1); assert.equal(revision,1);
  });
  await runCase("writer-to-owner", ["room-create-share"], async () => {
    row = await first.evaluate(() => (window as any).send("signed hello")); assert.ok(row);
    assert.deepEqual(await second.evaluate(value => (window as any).receive(value),row),{author:writer.pub,body:"signed hello"});
  });
  for (const [name, patch] of [["forged-author",{author:owner.pub}], ["forged-id",{id:"s3rch:chat:"+"a".repeat(64)}], ["unsigned",{sig:undefined}]] as const)
    await runCase(name,["writer-to-owner"],async()=>{
      assert.equal(await second.evaluate(value => (window as any).receive(value),{...row,...patch}),null);
    });
  await runCase("owner-to-writer",["room-create-share"],async()=>{
    reply = await second.evaluate(() => (window as any).send("signed reply")); assert.ok(reply);
    assert.deepEqual(await first.evaluate(value => (window as any).receive(value),reply),{author:owner.pub,body:"signed reply"});
  });
  await runCase("parent-revocation",["writer-to-owner","owner-to-writer"],async()=>{
    revoked = true;
    assert.equal(await first.evaluate(value => (window as any).receive(value),reply),null);
    assert.equal(await second.evaluate(value => (window as any).receive(value),row),null);
    assert.deepEqual(errors,[]);
  });
  if (caseNames.some(name=>outcomes.get(name)!=="pass")) process.exitCode = 1;
} finally { await browser?.close(); server.close(); }

}
void main().catch(() => {
  if (!outcomes.has("room-create-share")) report("room-create-share", "fail");
  for (const name of caseNames) if (!outcomes.has(name)) report(name, "blocked", ["room-create-share"]);
  console.error("Signed room scenario setup or cleanup failed."); process.exitCode = 1;
}).finally(() => {
  const result = writeNightlyCaseResults({ suite: "signed-room-chat", expectedCases: caseNames,
    cases: caseNames.map(name => ({ name, status: outcomes.get(name) === "pass" ? "passed" : outcomes.get(name) === "fail" ? "failed" : "blocked" })) });
  if (result.status !== "passed") process.exitCode = 1;
}).catch(() => {
  console.error("Signed room case report could not be written."); process.exitCode = 1;
});
