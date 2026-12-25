import { createSeaPair } from "@/lib/identity/sea";
import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveSquadForum } from "../components/LiveSquadForum";
import { createSquadConnection } from "./squad-connection";
import { seaToPrincipalKey } from "./identity/forum-check";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import type { SeaPair } from "./identity/sea";
async function setup() {
  const pair = await createSeaPair(), squad = { owner: pair.pub, forumId: `forum_${seaToPrincipalKey(pair.pub)}_${"a".repeat(32)}`, label: "Connected test Squad" };
  const identity = {currentKey:pair.pub, expiresAt:Date.now()+300000};
  const options = { squad, origin: "https://s3r.ch", session: () => identity, authorityEndpoint: "/forums/authority", assignmentBase: "/forums/assignment",
    config: FORUM_AUTHORITY_CONFIG };
  const actions: string[] = [];
  const fetcher: typeof fetch = async url => {
    actions.push(String(url));
    return Response.json({ ok: true });
  };
  return { pair, options, actions, fetcher, scope: { forum: squad.forumId, owner: pair.pub } };
}
test("connection gates transport before sign-in and withdraws synchronously on disconnect", async () => {
  const h = await setup(), states: string[] = [];
  const c = createSquadConnection({ ...h.options, fetch: h.fetcher, onState: s => states.push(s) });
  await assert.rejects(c.source.assignments!.abort(h.scope, "a".repeat(32)));
  assert.equal(await c.selectKey(h.pair), true); assert.equal(states.at(-1), "connected");
  await c.source.assignments!.abort(h.scope, "a".repeat(32));
  assert.equal(c.sessionKey(), h.pair.pub);
  const logout = c.selectKey(null); assert.equal(states.at(-1), "disconnected");
  assert.equal(c.sessionKey(), null);
  await assert.rejects(c.source.assignments!.abort(h.scope, "a".repeat(32)));
  assert.equal(await logout, true); assert.equal(h.actions.length, 1); c.dispose();
});
test("superseded login cannot reactivate authority after logout or disposal", async () => {
  const h = await setup(); let release: (() => void) | undefined;
  const gate = new Promise<void>(r => { release = r; });
  const c = createSquadConnection({ ...h.options, fetch: async (url, init) => { await gate; return h.fetcher(url, init); } });
  assert.equal(await c.selectKey(h.pair), true);
  const pending = c.source.assignments!.abort(h.scope, "a".repeat(32));
  await c.selectKey(null);
  release!();
  await assert.rejects(pending);
  await assert.rejects(c.source.assignments!.abort(h.scope, "a".repeat(32)));
  c.dispose(); assert.equal(await c.selectKey(h.pair), false);
});
test("connection expires before the five-minute server session", async t => {
  const h = await setup();
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1700000000000 });
  const states: string[] = [], c = createSquadConnection({ ...h.options, fetch: h.fetcher, onState: s => states.push(s) });
  assert.equal(await c.selectKey(h.pair), true);
  t.mock.timers.tick(240000); assert.equal(c.sessionKey(), null); assert.equal(states.at(-1), "disconnected");
  await assert.rejects(c.source.assignments!.abort(h.scope, "a".repeat(32))); c.dispose();
});
test("live wrapper renders empty and disconnected before client authentication", async () => {
  const h = await setup();
  const html = renderToStaticMarkup(createElement(LiveSquadForum, { ...h.options, pair: null }));
  assert.match(html, /Disconnected/); assert.match(html, /Connect Squad/); assert.match(html, /Connected test Squad/);
  assert.doesNotMatch(html, /Squad · preview/);
});

test("Squad refuses mismatched keys and withdraws on login replacement", async () => {
  const h = await setup();
  let identity = h.options.session();
  const c = createSquadConnection({...h.options, fetch:h.fetcher, session:()=>identity});
  assert.equal(await c.selectKey(await createSeaPair()), false);
  assert.equal(await c.selectKey(h.pair), true);
  identity = {...identity};
  assert.equal(c.sessionKey(), null);
  await assert.rejects(c.source.assignments!.abort(h.scope, "a".repeat(32)));
  assert.deepEqual(h.actions, []);
  c.dispose();
});
