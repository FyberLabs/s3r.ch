import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const site = "https://test.s3r.ch";
const issuer = "https://auth.test.hyperme.sh/realms/controlplane";
const oidc = issuer + "/protocol/openid-connect";

export function validAuthorization(url, path) {
  const params = url.searchParams;
  return url.origin + url.pathname === oidc + "/auth" &&
    params.get("client_id") === "s3rch-web" &&
    params.get("redirect_uri") === site + path &&
    params.get("response_type") === "code" &&
    params.get("code_challenge_method") === "S256" &&
    Boolean(params.get("code_challenge") && params.get("state") && params.get("nonce"));
}

// Only fixed operation names and HTTP status codes may enter CI logs.
export function enrollmentProgress(page) {
  const operations = new Map([
    [oidc + "/token", "token"],
    ["https://api.test.hyperme.sh/auth/sea/challenge", "challenge"],
    ["https://api.test.hyperme.sh/auth/sea/complete", "complete"],
  ]);
  const states = new Map();
  function observe(request, status) {
    const operation = operations.get(request.url());
    if (operation && request.method() === "POST") states.set(operation, status);
  }
  page.on("request", request => observe(request, "pending"));
  page.on("requestfailed", request => observe(request, "failed"));
  page.on("response", response => observe(response.request(), response.status()));
  return () => Array.from(operations.values(), op => op + "=" + (states.get(op) ?? "unseen")).join(" ");
}

async function beginPkceSignIn(page, path) {
  const button = page.getByRole("button", { name: "Sign in with your account", exact: true });
  await button.waitFor();
  let last;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      await Promise.all([
        page.waitForURL(url => validAuthorization(url, path), { timeout: 3000 }),
        button.click({ timeout: 500 }),
      ]);
      return;
    } catch (error) {
      last = error;
      if (validAuthorization(new URL(page.url()), path)) return;
      await delay(250);
    }
  }
  throw last;
}

async function verify(browser, path, username, password, firstEnrollment) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  let progress = () => "";
  let stage = "static page";
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const response = await page.goto(site + path, { waitUntil: "load" });
    if (response.status() !== 200 || page.url() !== site + path) throw Error();
    stage = "S256 authorization";
    await page.getByRole("heading", { name: "Sign in to s3r.ch", exact: true }).waitFor();
    await beginPkceSignIn(page, path);
    stage = "TEST issuer login";
    const form = page.locator("#kc-form-login");
    const action = new URL(await form.getAttribute("action"), page.url());
    if (!action.href.startsWith(issuer + "/login-actions/authenticate?") ||
        !validAuthorization(new URL(page.url()), path)) throw Error();
    await form.locator("#username").fill(username);
    await form.locator("#password").fill(password);
    stage = "token exchange and first enrollment";
    progress = enrollmentProgress(page);
    const [token] = await Promise.all([
      page.waitForResponse(r => r.url() === oidc + "/token" && r.request().method() === "POST"),
      firstEnrollment(page),
      form.locator("#kc-login").click(),
    ]);
    stage = "token exchange";
    if (token.status() !== 200 || token.headers()["access-control-allow-origin"] !== site) throw Error();
    stage = "signed-in SEA session";
    await page.getByRole("heading", { name: "Your session", exact: true }).waitFor();
    if (page.url() !== site + path) throw Error();
    console.log("TEST PKCE passed", path);
    return true;
  } catch {
    // Browser errors can contain authorization codes, form data or tokens.
    console.error("TEST PKCE failed", path, stage, progress());
    return false;
  } finally {
    await context.close();
  }
}

async function main() {
  const { firstEnrollment } = await import("./sea-first-login.mjs");
  const actors = JSON.parse(readFileSync(0, "utf8"));
  if (!Array.isArray(actors) || actors.length !== 2 || actors[0].username === actors[1].username ||
      actors.some(a => !a.username || !a.password)) throw Error();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [i, path] of ["/forum", "/forum/"].entries()) {
      const {username, password} = actors[i];
      if (!await verify(browser, path, username, password, firstEnrollment)) process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("TEST PKCE browser setup or cleanup failed");
    process.exitCode = 1;
  });
}
