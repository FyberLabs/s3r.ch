import type { Browser, Page } from "playwright-core";
import { hexToString, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { MESH_LINK_STATEMENT, SIWE_STATEMENT } from "../lib/identity/config";
import { isSeaPubkey } from "../lib/identity/forum-check";
import { buildMeshLinkStatement } from "../lib/identity/mesh-link";
import { parseSiweMessage } from "../lib/identity/siwe";
import { TEST_SIGNUP_ORIGIN, TEST_SIGNUP_ROUTE, parseTestSignupScope, signTestSeaSignup } from "../lib/identity/test-sea-signup";
import { isSeaPair } from "../lib/identity/sea";
import { readPrivateBotFile } from "../lib/forum-bot-local-access";
import { parseSiteSeaSessionStatus } from "../lib/identity/site-sea-session-status";
import { squadView } from "../lib/squad-view";

const origin = new URL(TEST_SIGNUP_ORIGIN);
const timeout = 20_000;

function isDeviceTransferSigningMessage(message: string, address: string) {
  const lines = message.split("\n");
  return lines.length === 15 && lines[0] === "Authorize SEA device transfer" &&
    lines[1] === "Protocol: s3r.ch-device-transfer-wallet-v1" &&
    lines[2] === "Site: " + origin.origin && lines[3] === "Destination: " + origin.origin &&
    lines[4] === "Application: s3r.ch" &&
    /^Tenant: [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(lines[5]) &&
    /^Audience: [!-~]{1,128}$/.test(lines[6]) &&
    /^Principal: [A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(lines[7]) &&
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

async function createSquad(page: Page, label: string) {
  await page.getByLabel("Name", { exact: true }).fill(label);
  const [response] = await Promise.all([
    page.waitForResponse(value => value.url() === origin.origin + "/api/squad/create" &&
      value.request().method() === "POST", { timeout }),
    page.getByRole("button", { name: "Create squad", exact: true }).click(),
  ]);
  if (!response.ok()) throw Error("Squad creation failed");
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

async function openFreshWalletSession(page: Page, wallet = privateKeyToAccount(generatePrivateKey()), transfer = false) {
  await installWallet(page, wallet, transfer);
  await page.goto(origin.origin + "/", { waitUntil: "domcontentloaded" });
  const signIn = page.locator("#sign-in");
  await signIn.getByRole("button", { name: /Browser wallet/ }).click();
  await signIn.getByRole("button", { name: "Sign in with wallet" }).click();
  await signIn.getByRole("checkbox", { name: "I confirm that I am at least 18 years old" }).check();
  const [verified] = await Promise.all([
    page.waitForResponse(response => response.url() === origin.origin + "/api/identity/verify" &&
      response.request().method() === "POST", { timeout }),
    signIn.getByRole("button", { name: "Continue", exact: true }).click(),
  ]);
  if (!verified.ok() || page.url() !== origin.origin + "/") throw Error("Fresh TEST wallet sign-in failed");
  return wallet.address.toLowerCase();
}

/** Register an ordinary user in the caller's fresh browser without creating a Squad. */
export async function enrollFreshTestSeaUser(
  page: Page, suite: "s3rch-squad-signup" | "s3rch-device-transfer", receivingPage?: Page,
) {
  requireScheduledSignup(suite);
  const transfer = suite === "s3rch-device-transfer";
  if (receivingPage && (!transfer || page.context() === receivingPage.context())) throw Error("Separate receiving browser required");
  const wallet = privateKeyToAccount(generatePrivateKey());
  if (receivingPage) await installWallet(receivingPage, wallet, transfer);
  await openFreshWalletSession(page, wallet, transfer);
  const identity = page.locator("#sign-in").getByTestId("sea-identity-session");
  await identity.getByRole("button", { name: "Register TEST identity" }).click();
  await identity.getByText("TEST identity registered. Use your saved identity to continue.").waitFor();
  await identity.getByRole("button", { name: "Use saved identity" }).click();
  await identity.getByText("Identity session ready.").waitFor();

  const session = await page.evaluate(async () => {
    const response = await fetch("/api/identity/sea/session", {
      cache: "no-store", credentials: "same-origin", redirect: "error",
    });
    if (!response.ok) throw Error("TEST identity session unavailable");
    return response.json();
  });
  const active = parseSiteSeaSessionStatus(session, Date.now());
  if (!active?.principal || active.currentKey !== active.principal) throw Error("Fresh TEST identity required");
  return active.principal;
}

/** Register the agent's native SEA key under a separate, fresh TEST wallet session. */
export async function registerFreshSquadAgent(browser: Browser, tenant: string, pairFile: string, principal: string) {
  requireScheduledSignup("s3rch-squad-signup");
  const pair: unknown = JSON.parse(readPrivateBotFile(pairFile, 4096).toString("utf8"));
  if (!isSeaPair(pair) || pair.pub !== principal) throw Error("Unexpected Squad agent key");
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const wallet = await openFreshWalletSession(page);
    const url = origin.origin + TEST_SIGNUP_ROUTE;
    const options = { timeout, maxRedirects: 0 };
    const contextResponse = await page.request.get(url, options);
    if (!contextResponse.ok()) throw Error("Squad agent signup context unavailable");
    const scope = parseTestSignupScope(await contextResponse.json());
    if (!scope || scope.tenant !== tenant || scope.wallet !== wallet) throw Error("Unexpected Squad agent signup scope");
    const proof = signTestSeaSignup(pair, scope, Math.floor(Date.now() / 1000));
    const response = await page.request.post(url, { ...options, headers: { Origin: origin.origin }, data: proof });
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

/** Owner setup for the scheduled browser journey, with a new wallet and clean storage each run. */
export async function setupFreshSquadOwner(browser: Browser) {
  requireScheduledSignup("s3rch-squad-signup");
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const principal = await enrollFreshTestSeaUser(page, "s3rch-squad-signup");
    await page.getByRole("banner").getByRole("link", { name: "Feed", exact: true }).click();
    await page.getByRole("link", { name: "View squads", exact: true }).click();
    await page.waitForURL(origin.origin + "/feed/squad");
    const first = await createSquad(page, "TEST Squad");
    const second = await createSquad(page, "Other TEST Squad");
    if (first.forumId === second.forumId || first.owner !== principal || second.owner !== principal) throw Error("Expected two owner-created Squads");
    return { page, forum: first.forumId, otherForum: second.forumId, owner: first.owner, close: () => context.close() };
  } catch (error) {
    await context.close();
    throw error;
  }
}
