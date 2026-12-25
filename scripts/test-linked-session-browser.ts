/** Scheduled isolated browser/HTTP admission contract; no deployed identity. */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { siteSeaSession } from "../lib/identity/site-sea-session-server";
import { writeNightlyCaseResults } from "./nightly-case-results.mjs";
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright-core";
import { linkedSessionFixture } from "./fixtures/linked-session";
import type { LinkedCredential } from "../lib/identity/linked-session-admission";
import { createSeaSessionHandlers } from "../lib/identity/sea-session-http";
const names = ["wallet-linked-session", "oidc-linked-session", "replayed-proof-refused", "revoked-link-refused", "stale-source-refused", "missing-source-refused"];
const cases = names.map(name => ({ name, status: "blocked", reason: "not-run" }));
const report = (status: string, reason?: string) => {
  const result = writeNightlyCaseResults({ suite: "linked-session", expectedCases: names, cases });
  console.log(JSON.stringify({ ...result, status: status === "failed" ? "failed" : result.status, ...(reason ? { reason } : {}) }));
};
if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "schedule") {
  report("blocked", "scheduled-ci-required"); process.exit(1);
}
type Prepared = { challenge: string; proof: unknown };
type ExchangeResult = { status: number; session: { key: string } | null };
async function main() {
  let browser: Browser | undefined;
  try {
    const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: "ts", contents: `
import { createLinkedWalletClient } from './lib/identity/linked-wallet-client';
window.exerciseWallet = async address => {
  let signatures = 0;
  const client = createLinkedWalletClient({fetch,origin: location.origin, clock: () => 200,
    current: () => ({address, chainId:'1', walletRevision:0, sessionRevision:0}),
    signMessage: async message => { signatures++; return (await (await fetch('/fixture/sign', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({message})})).json()).signature; }
  });
  return {ok:await client.signIn(), signatures};
};` }, bundle: true, write: false, platform: "browser", format: "iife" });
    browser = await chromium.launch({ headless: true });
    for (const row of cases) {
      const fixture = await linkedSessionFixture(row.name === "oidc-linked-session" ? "oidc" : "wallet");
      const origin = "https://s3r.ch", handlers = createSeaSessionHandlers({ origin, sessions: fixture.sessions });
      const context: BrowserContext = await browser.newContext();
      try {
        const page: Page = await context.newPage();
        let unexpected = false, hostedUnavailable = false;
        await context.route("**/*", async (route: Route) => {
          const req = route.request(), url = new URL(req.url());
          if (url.origin !== origin) { unexpected = true; await route.abort(); return; }
          if (url.pathname === "/") { await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Isolated linked admission</title>" }); return; }
          const request = new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
          let response: Response;
          if (url.pathname === "/fixture/sign") {
            const { message } = await request.json(); response = Response.json({ signature: await fixture.signWalletMessage(message) });
          } else if (url.pathname === "/fixture/proof") {
            const { challenge } = await request.json();
            response = Response.json(await fixture.proof(challenge));
          } else if (url.pathname === "/fixture/session") response = Response.json(await handlers.authenticate(request));
          else if (url.pathname.endsWith("/linked-challenge")) response = hostedUnavailable ? await siteSeaSession(request, "linked-challenge", {}) : await handlers["linked-challenge"](request);
          else if (url.pathname.endsWith("/linked-exchange")) response = await handlers["linked-exchange"](request);
          else { unexpected = true; await route.abort(); return; }
          const headers = Object.fromEntries(response.headers);
          const cookies = response.headers.getSetCookie();
          if (cookies.length) headers["set-cookie"] = cookies.join("\n");
          await route.fulfill({ status: response.status, headers, body: await response.text() });
        });
        await page.goto(origin);
        if (row.name === "wallet-linked-session") {
          await page.addScriptTag({ content: bundle.outputFiles[0].text });
          const exercise = () => page.evaluate((address: string) => (window as unknown as { exerciseWallet: (address: string) => Promise<{ok: boolean; signatures: number}> }).exerciseWallet(address), (fixture.credential as {address: string}).address);
          hostedUnavailable = true;
          assert.deepEqual(await exercise(), { ok: false, signatures: 0 });
          hostedUnavailable = false;
          assert.deepEqual(await exercise(), { ok: true, signatures: 1 });
          const session = await page.evaluate(async () => (await fetch("/fixture/session")).json());
          assert.deepEqual(session, { key: fixture.principal }); assert.equal(unexpected, false);
          row.status = "passed"; row.reason = "verified"; continue;
        }
        const prepared: Prepared = await page.evaluate(async (credential: LinkedCredential): Promise<Prepared> => {
          const response = await fetch("/api/identity/sea/linked-challenge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ credential }) });
          if (response.status !== 200) throw Error("challenge-refused");
          const { challenge } = await response.json();
          const proof = await (await fetch("/fixture/proof", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge }) })).json();
          return { challenge, proof };
        }, fixture.credential);
        if (row.name === "revoked-link-refused") fixture.revoke();
        if (row.name === "stale-source-refused") fixture.stale();
        if (row.name === "missing-source-refused") fixture.unavailable();
        const exchange = (): Promise<ExchangeResult> => page.evaluate(async (body: Prepared): Promise<ExchangeResult> => {
          const result = await fetch("/api/identity/sea/linked-exchange", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
          const session = await (await fetch("/fixture/session")).json();
          return { status: result.status, session };
        }, prepared);
        const first: ExchangeResult = await exchange();
        if (row.name.endsWith("linked-session") || row.name === "replayed-proof-refused") {
          assert.equal(first.status, 200); assert.deepEqual(first.session, { key: fixture.principal });
          if (row.name === "replayed-proof-refused") {
            // Restore the bound challenge cookie to exercise server replay storage,
            // rather than stopping at the normally cleared cookie.
            await context.addCookies([{ name: "__Host-s3rch-squad-challenge", value: prepared.challenge, domain: "s3r.ch", path: "/", secure: true, httpOnly: true, sameSite: "Strict" }]);
            assert.equal((await exchange()).status, 403);
          }
        } else { assert.equal(first.status, 403); assert.equal(first.session, null); }
        assert.equal(unexpected, false);
        row.status = "passed"; row.reason = "verified";
      } catch { row.status = "failed"; row.reason = "admission-contract-failed"; throw Error(row.reason); }
      finally { await context.close(); }
    }
    report("passed");
  } catch { report(browser ? "failed" : "blocked", browser ? "admission-contract-failed" : "browser-unavailable"); process.exitCode = 1; }
  finally { await browser?.close(); }
}
void main();
