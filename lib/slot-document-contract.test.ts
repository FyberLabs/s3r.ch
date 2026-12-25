import test from "node:test";
import assert from "node:assert/strict";
import { parseForumFile } from "./forum";
import { buildRevision } from "./build-revision";

test("legacy forum v1 fills additive arrays while expanded v1 remains stable",()=>{
  const legacy={v:1,channels:[],bots:[],memberships:[],messages:[]};
  const expanded={...legacy,invites:[],groups:[],groupMembers:[],desktops:[]};
  const first=parseForumFile(legacy);assert.equal(first.ok,true);if(!first.ok)throw Error();
  assert.deepEqual(first.file,expanded);assert.deepEqual(parseForumFile(expanded),first);
  assert.deepEqual(parseForumFile({...expanded,v:2}),{ok:false,reason:"unknown-version"});
});
test("version probe reports only the configured immutable build revision",async()=>{
  const saved=process.env.APP_BUILD_REVISION;
  try{
    for(const value of ["a".repeat(40),"main","private", "A".repeat(40),""]){
      process.env.APP_BUILD_REVISION=value;
      assert.deepEqual({revision:buildRevision()},{revision:value==="a".repeat(40)?value:null});
    }
  }finally{if(saved===undefined)delete process.env.APP_BUILD_REVISION;else process.env.APP_BUILD_REVISION=saved;}
});

test("standalone smoke accepts additive Gun health fields and refuses missing or malformed status", async () => {
  const { spawnSync } = await import("node:child_process");
  const { resolve } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const helper = resolve("scripts/smoke-gun-health.cjs");
  for (const gun of [{ status: "external" }, { status: "external", health: "not-configured", checkedAt: null },
    { status: "external", health: "ok", checkedAt: 123 }]) {
    const result = spawnSync(process.execPath, [helper], { cwd: tmpdir(), input: JSON.stringify({ dependencies: { gun } }) });
    assert.equal(result.status, 0);
  }
  for (const input of ["", "broken", "null", "{}", JSON.stringify({ dependencies: { gun: { status: "ok" } } })]) {
    const result = spawnSync(process.execPath, [helper], { cwd: tmpdir(), input });
    assert.equal(result.status, 1);
  }
});
