import { forumTarget } from "./nightly-squad-service";
import { setTimeout as delay } from "node:timers/promises";
import type { APIResponse, Browser, Page } from "playwright-core";
import { hexToString, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { MESH_LINK_STATEMENT, SIWE_STATEMENT } from "../lib/identity/config";
import { isSeaPubkey } from "../lib/identity/forum-check";
import { buildMeshLinkStatement } from "../lib/identity/mesh-link";
import { parseSiweMessage } from "../lib/identity/siwe";
import { TEST_SIGNUP_ORIGIN, TEST_SQUAD_FIXTURE, TEST_SQUAD_ROLE, parseTestSignupScope,
  signTestSeaSignup, type TestSquadAgentRole, type TestSquadRole } from "../lib/identity/test-sea-signup";
import { testSquadFixtureToken } from "../lib/identity/test-squad-fixture-token";
import { isSeaPair } from "../lib/identity/sea";
import { readPrivateBotFile } from "../lib/forum-bot-local-access";
import { parseSiteSeaSessionStatus } from "../lib/identity/site-sea-session-status";
import { squadView } from "../lib/squad-view";

const origin = new URL(TEST_SIGNUP_ORIGIN);
const TEST_SIGNUP_ROUTE = "/api/identity/sea-signup";
const timeout = 20_000;
type ReportStage = (stage: string) => void;

function fixtureHeaders(token: string, role: TestSquadRole) {
  return { [TEST_SQUAD_FIXTURE]: token, [TEST_SQUAD_ROLE]: role };
}

function expectedFixture(scope: ReturnType<typeof parseTestSignupScope>, token: string, role: TestSquadRole) {
  const expected = testSquadFixtureToken(token);
  return expected !== null && scope?.fixture?.id === expected.id &&
    scope.fixture.until === expected.until && scope.fixture.role === role;
}

async function routeFixtureWallet(page: Page, token: string, role: TestSquadRole) {
  await page.route(origin.origin + "/api/identity/verify", async route => {
    const request = route.request();
    if (request.frame() !== page.mainFrame() || request.method() !== "POST") return route.abort();
    const response = await route.fetch({
      method: "PUT", headers: { ...await request.allHeaders(), ...fixtureHeaders(token, role) }, maxRedirects: 0,
    });
    return route.fulfill({ response });
  });
}

function isDeviceTransferSigningMessage(message: string, address: string) {
  const lines = message.split("\n");
  return lines.length === 15 && lines[0] === "Authorize SEA device transfer" &&
    lines[1] === "Protocol: s3r.ch-device-transfer-wallet-v1" &&
    lines[2] === "Site: " + origin.origin && lines[3] === "Destination: " + origin.origin &&
    lines[4] === "Application: s3r.ch" &&
    /^Tenant: [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(lines[5]) &&
    /^Audience: [!-~]{1,128}$/.test(lines[6]) &&
    /^Principal: [A-Za-z0-9_-]{64}\.[A-Za-z0-9_-]{64}$/.test(lines[7]) &&
    lines[8] === "Wallet: " + address && /^Role: (sender|receiver)$/.test(lines[9]) &&
    /^Pairing session: [A-Za-z0-9_-]{43}$/.test(lines[10]) &&
    (lines[9] === "Role: sender" ? lines[11] === "Pairing transcript: " : /^Pairing transcript: [A-Za-z0-9_-]{43}$/.test(lines[11])) &&
    /^Browser challenge: [A-Za-z0-9_-]{43}$/.test(lines[12]) &&
    /^Issued at: \d{1,10}$/.test(lines[13]) && /^Expires at: \d{1,10}$/.test(lines[14]);
}

/** Allow only the fresh TEST wallet's enrollment and designated device transfer. */
export function testSquadWalletMessage(raw: unknown, address: string, transfer = false) {
  if (typeof raw !== "string" || !/^0x(?:[a-fA-F0-9]{2}){1,1500}$/.test(raw)) throw Error("Invalid wallet message");
  const message = hexToString(raw as Hex);
  if (transfer && isDeviceTransferSigningMessage(message, address)) return message;
  if (message.startsWith(MESH_LINK_STATEMENT + "\n")) {
    const publicKey = message.split("\n").at(-1)?.replace(/^SEA pub: /, "");
    if (publicKey && isSeaPubkey(publicKey) && message === buildMeshLinkStatement({
      domain: origin.host, uri: origin.origin, address, seaPub: publicKey,
    })) return message;
    throw Error("Invalid wallet link");
  }
  const login = parseSiweMessage(message);
  if (login.domain !== origin.host || login.uri !== origin.origin || login.address !== address ||
      login.statement !== SIWE_STATEMENT || login.chainId !== sepolia.id ||
      login.resources?.length || login.requestId) throw Error("Invalid TEST wallet login");
  return message;
}

async function createSquad(page: Page, label: string, which: "first" | "second", reportStage: ReportStage) {
  const phase = "squad-" + which;
  reportStage(phase + "-form");
  await page.getByLabel("Name", { exact: true }).fill(label);
  reportStage(phase + "-submit");
  const [response] = await Promise.all([
    page.waitForResponse(value => value.url() === forumTarget("/forums/create") &&
      value.request().method() === "POST", { timeout }),
    page.getByRole("button", { name: "Create squad", exact: true }).click(),
  ]);
  if (!response.ok()) {
    reportStage(phase + "-create-http-" + response.status());
    throw Error("Squad creation failed");
  }
  reportStage(phase + "-result");
  const body = await response.json();
  const squad = squadView(body?.squad);
  if (!squad.live || squad.label !== label) throw Error("Unexpected new Squad");
  return squad;
}

function requireScheduledSignup(suite: "s3rch-squad-signup" | "s3rch-device-transfer") {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "schedule" ||
      process.env.NIGHTLY_SUITE !== suite ||
      (suite === "s3rch-device-transfer" &&
       process.env.GITHUB_WORKFLOW_REF !== "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main")) {
    throw Error("Scheduled TEST signup context required");
  }
}

async function installWallet(page: Page, wallet: ReturnType<typeof privateKeyToAccount>, transfer: boolean) {
  page.setDefaultTimeout(timeout);
  await page.exposeBinding("signSquadTestWallet", ({ frame }, raw: unknown, account: unknown) => {
    if (frame !== page.mainFrame() || new URL(frame.url()).origin !== origin.origin ||
        typeof account !== "string" || account.toLowerCase() !== wallet.address.toLowerCase()) {
      throw Error("Invalid TEST wallet context");
    }
    return wallet.signMessage({ message: testSquadWalletMessage(raw, wallet.address, transfer) });
  });
  await page.addInitScript(({ site, address, chain }) => {
    if (window.top !== window || window.location.origin !== site) return;
    const sign = (window as unknown as {
      signSquadTestWallet(raw: unknown, account: unknown): Promise<string>;
    }).signSquadTestWallet;
    let connected = false;
    Object.defineProperty(window, "ethereum", {
      value: {
        on() {},
        removeListener() {},
        async request({ method, params = [] }: { method: string; params?: unknown[] }) {
          if (method === "eth_chainId") return chain;
          if (method === "eth_accounts") return connected ? [address] : [];
          if (method === "eth_requestAccounts") { connected = true; return [address]; }
          if (method === "personal_sign" && connected) return sign(params[0], params[1]);
          throw Error("Unsupported TEST wallet request");
        },
      },
    });
  }, { site: origin.origin, address: wallet.address, chain: "0x" + sepolia.id.toString(16) });
}

async function openFreshWalletSession(page: Page, wallet = privateKeyToAccount(generatePrivateKey()),
  transfer = false, reportStage: ReportStage = () => {}) {
  reportStage("wallet-install");
  await installWallet(page, wallet, transfer);
  reportStage("landing-page");
  const landing = await page.goto(origin.origin + "/", { waitUntil: "domcontentloaded" });
  if (landing && !landing.ok()) {
    reportStage("landing-page-http-" + landing.status());
    throw Error("TEST landing page unavailable");
  }
  const signIn = page.locator("#sign-in");
  reportStage("wallet-connect");
  await signIn.getByRole("button", { name: /Browser wallet/ }).click();
  const sign = signIn.getByRole("button", { name: "Sign in with wallet", exact: true });
  reportStage("wallet-connect-ready");
  await sign.waitFor({ state: "visible" });
  reportStage("wallet-sign");
  await sign.click();
  reportStage("wallet-age-confirmation");
  await signIn.getByRole("checkbox", { name: "I confirm that I am at least 18 years old" }).check();
  reportStage("wallet-verify");
  const [verified] = await Promise.all([
    page.waitForResponse(response => response.url() === origin.origin + "/api/identity/verify" &&
      response.request().method() === "POST", { timeout }),
    signIn.getByRole("button", { name: "Continue", exact: true }).click(),
  ]);
  if (!verified.ok()) reportStage("wallet-verify-http-" + verified.status());
  if (!verified.ok() || page.url() !== origin.origin + "/") throw Error("Fresh TEST wallet sign-in failed");
  return wallet.address.toLowerCase();
}

/** Register an ordinary user in the caller's fresh browser without creating a Squad. */
export async function enrollFreshTestSeaUser(
  page: Page, suite: "s3rch-squad-signup" | "s3rch-device-transfer", receivingPage?: Page,
  reportStage: ReportStage = () => {},
) {
  requireScheduledSignup(suite);
  const transfer = suite === "s3rch-device-transfer";
  if (receivingPage && (!transfer || page.context() === receivingPage.context())) throw Error("Separate receiving browser required");
  const wallet = privateKeyToAccount(generatePrivateKey());
  if (receivingPage) await installWallet(receivingPage, wallet, transfer);
  await openFreshWalletSession(page, wallet, transfer, reportStage);
  const identity = page.locator("#sign-in").getByTestId("sea-identity-session");
  reportStage("sea-register");
  await identity.getByRole("button", { name: "Register TEST identity" }).click();
  await identity.getByText("TEST identity registered. Use your saved identity to continue.").waitFor();
  reportStage("sea-activate");
  await identity.getByRole("button", { name: "Use saved identity" }).click();
  await identity.getByText("Identity session ready.").waitFor();

  reportStage("sea-session");
  const readSession = () => page.evaluate(async () => {
    const response = await fetch("/api/identity/sea/session", {
      cache: "no-store", credentials: "same-origin", redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    const body: unknown = response.ok ? await response.json().catch(() => null) : null;
    return { status: response.status, body };
  });
  let session = await readSession();
  for (let retry = 0; session.status === 503 && retry < 2; retry++) {
    // Give the authority another evaluation second after temporary unavailability.
    await delay(1_000);
    session = await readSession();
  }
  if (session.status !== 200) {
    reportStage("sea-session-http-" + session.status);
    throw Error("TEST identity session unavailable");
  }
  const active = parseSiteSeaSessionStatus(session.body, Date.now());
  if (!active?.principal || active.currentKey !== active.principal) {
    reportStage(!active ? "sea-session-invalid" : !active.enabled ? "sea-session-disabled" :
      !active.principal ? "sea-session-inactive" : "sea-session-rotated");
    throw Error("Fresh TEST identity required");
  }
  return active.principal;
}

/** Register the agent's native SEA key under a separate, fresh TEST wallet session. */
export async function registerFreshSquadAgent(browser: Browser, tenant: string, fixture: string,
  role: TestSquadAgentRole, pairFile: string, principal: string) {
  requireScheduledSignup("s3rch-squad-signup");
  const pair: unknown = JSON.parse(readPrivateBotFile(pairFile, 4096).toString("utf8"));
  if (!isSeaPair(pair) || pair.pub !== principal) throw Error("Unexpected Squad agent key");
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    await routeFixtureWallet(page, fixture, role);
    const wallet = await openFreshWalletSession(page);
    const url = origin.origin + TEST_SIGNUP_ROUTE;
    const headers = fixtureHeaders(fixture, role);
    const options = { timeout, maxRedirects: 0, headers };
    const contextResponse = await page.request.get(url, options);
    if (!contextResponse.ok()) throw Error("Squad agent signup context unavailable");
    const scope = parseTestSignupScope(await contextResponse.json());
    if (!scope || scope.tenant !== tenant || scope.wallet !== wallet || !expectedFixture(scope, fixture, role)) {
      throw Error("Unexpected Squad agent signup scope");
    }
    const proof = signTestSeaSignup(pair, scope, Math.floor(Date.now() / 1000));
    const response = await page.request.post(url, { ...options, headers: { ...headers, Origin: origin.origin }, data: proof });
    if (!response.ok() || (await response.json())?.created !== true) throw Error("Squad agent signup failed");
  } finally {
    await context.close();
  }
}

/** Keep the enrolled source and its genesis keyring in the same browser tab. */
export async function setupFreshDeviceTransferOwner(source: Page, receiver: Page) {
  const principal = await enrollFreshTestSeaUser(source, "s3rch-device-transfer", receiver);
  await source.getByRole("link", { name: "Add another device / receive identity", exact: true }).click();
  await source.waitForURL(origin.origin + "/identity/devices");
  await receiver.goto(origin.origin + "/identity/devices");
  for (const page of [source, receiver]) {
    await page.getByText("Use the externally owned wallet linked to your SEA identity on both devices.", { exact: true }).waitFor();
  }
  return { principal, origin: origin.origin };
}

/** Record only a fixed phase or status from the signup receiver. */
export async function squadRegistrationReceipt(method: "GET" | "POST", response: Pick<APIResponse, "ok" | "status" | "json"> & Partial<Pick<APIResponse, "headers">>,
  tenant: string, fixture: string) {
  const read = method === "GET";
  const phase = read ? "sea-register-scope" : "sea-register-submit";
  if (!response.ok()) {
    const status = response.status();
    const upstream = !read && status === 503 ? response.headers?.()["x-s3rch-signup-upstream"] : undefined;
    const suffix = upstream && /^(?:[1-5][0-9]{2}|no-response)$/.test(upstream) ? "-acl-" + upstream : "";
    return { forward: !read, stage: phase + "-http-" + status + suffix };
  }
  if (read) {
    const scope = parseTestSignupScope(await response.json().catch(() => null));
    if (!scope || scope.tenant !== tenant || !expectedFixture(scope, fixture, "owner")) {
      return { forward: false, stage: "sea-register-scope-mismatch" };
    }
  }
  return { forward: true, stage: read ? "sea-register-local-proof" : "sea-register-confirm" };
}

/** Owner setup for the scheduled browser journey, with a new wallet and clean storage each run. */
export async function setupFreshSquadOwner(browser: Browser, tenant: string, fixture: string) {
  requireScheduledSignup("s3rch-squad-signup");
  const context = await browser.newContext({ serviceWorkers: "block" });
  let stage = "browser-owner-setup";
  let sessionStatus = 0, configStatus = 0;
  try {
    const page = await context.newPage();
    await routeFixtureWallet(page, fixture, "owner");
    await page.route(origin.origin + TEST_SIGNUP_ROUTE, async route => {
      const request = route.request();
      const method = request.method();
      if (request.frame() !== page.mainFrame() || (method !== "GET" && method !== "POST")) return route.abort();
      stage = method === "GET" ? "sea-register-scope" : "sea-register-submit";
      const response = await route.fetch({
        headers: { ...await request.allHeaders(), ...fixtureHeaders(fixture, "owner") },
        maxRedirects: 0,
      });
      const receipt = await squadRegistrationReceipt(method, response, tenant, fixture);
      stage = receipt.stage;
      if (!receipt.forward) return route.abort();
      return route.fulfill({ response });
    });
    const principal = await enrollFreshTestSeaUser(page, "s3rch-squad-signup", undefined, value => { stage = value; });
    stage = "squad-navigation";
    page.on("response", response => {
      if (response.request().method() !== "GET") return;
      if (response.url() === origin.origin + "/api/identity/session") sessionStatus = response.status();
      if (response.url() === forumTarget("/forums/client-config")) configStatus = response.status();
    });
    await page.getByRole("banner").getByRole("link", { name: "Feed", exact: true }).click();
    await page.getByRole("link", { name: "View squads", exact: true }).click();
    await page.waitForURL(origin.origin + "/feed/squad");
    const recordStage: ReportStage = value => { stage = value; };
    const first = await createSquad(page, "TEST Squad", "first", recordStage);
    const second = await createSquad(page, "Other TEST Squad", "second", recordStage);
    stage = "squad-owners";
    if (first.forumId === second.forumId || first.owner !== principal || second.owner !== principal) throw Error("Expected two owner-created Squads");
    return { page, forum: first.forumId, otherForum: second.forumId, owner: first.owner, close: () => context.close() };
  } catch {
    await context.close();
    if (stage === "squad-first-form" || stage === "squad-second-form") {
      if (sessionStatus >= 400) stage = "squad-page-session-http-" + sessionStatus;
      else if (configStatus >= 400) stage = "squad-page-config-http-" + configStatus;
    }
    throw Error("Squad TEST signup check failed at " + stage);
  }
}
