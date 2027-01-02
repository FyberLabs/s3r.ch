import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const site = "https://test.s3r.ch";

function navigationResource(rootDir, pathname) {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return "/index.html";
  const relative = path.slice(1);
  const flat = join(rootDir, `${relative}.html`);
  if (existsSync(flat)) return `/${relative}.html`;
  const nested = join(rootDir, relative, "index.html");
  if (existsSync(nested)) return `${path}/index.html`;
  return "/index.html";
}

// Serve only local preview bytes at the registered browser origin. Never contact TEST.
export async function previewPage(browser, preview, rootDir) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== site || request.method() !== "GET") return route.abort();
    const resource = request.isNavigationRequest()
      ? navigationResource(rootDir, url.pathname)
      : url.pathname;
    const response = await page.request.get(preview + resource, { maxRedirects: 0 });
    await route.fulfill({ response });
  });
  return page;
}

export async function checkRedirects(browser, preview, issuer, rootDir) {
  const oidc = issuer + "/protocol/openid-connect";
  const page = await previewPage(browser, preview, rootDir);
  await page.routeWebSocket("**/*", socket => socket.close());
  await page.route(oidc + "/auth?*", route => route.fulfill({ contentType: "text/html", body: "<p>Issuer</p>" }));
  await page.route(oidc + "/token", route => route.fulfill({
    status: 400, headers: { "access-control-allow-origin": site }, json: { error: "invalid_grant" },
  }));
  const paths = ["/", ...["contacts", "feed", "feed/squad", "forum", "identity/devices", "media"]
    .flatMap(page => ["/" + page, "/" + page + "/"])];
  async function clickWhenReady(locator) {
    let last;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        await locator.click({ timeout: 500 });
        return;
      } catch (error) {
        last = error;
        await delay(250);
      }
    }
    throw last;
  }

  try {
    for (const path of paths) {
      const redirect = site + path;
      await Promise.all([
        page.waitForResponse(
          res => res.request().resourceType() === "script" && /\/assets\/index-[^/]+\.js$/.test(res.url()) && res.ok(),
          { timeout: 20000 },
        ),
        page.goto(redirect + "?task=example#section", { waitUntil: "load" }),
      ]);
      await delay(400);
      const name = path.startsWith("/identity/devices") ? "Authorize device transfer" : "Sign in with your account";
      if (path === "/feed" || path === "/feed/") {
        await clickWhenReady(page.getByRole("button", { name: "Account and posting", exact: true }));
      }
      await clickWhenReady(page.getByRole("button", { name, exact: true }));
      await page.waitForURL(url => url.origin + url.pathname === oidc + "/auth", { timeout: 30000 });
      const params = new URL(page.url()).searchParams;
      assert.equal(params.get("redirect_uri"), redirect);
      assert.equal(params.get("code_challenge_method"), "S256");
      const callback = new URL(redirect);
      callback.searchParams.set("code", "fixture");
      callback.searchParams.set("state", params.get("state"));
      const exchange = page.waitForRequest(req => req.url() === oidc + "/token" && req.method() === "POST");
      await page.goto(callback.href);
      assert.equal(new URLSearchParams((await exchange).postData()).get("redirect_uri"), redirect);
    }
  } finally {
    await page.close();
  }
}