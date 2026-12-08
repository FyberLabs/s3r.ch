import { chromium } from "playwright-core";
import { recoverMessageAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { TEST_SIGNUP_ORIGIN } from "../lib/identity/test-sea-signup";
import { openFreshWalletAgePrompt } from "./nightly-squad-owner-setup";

if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") {
  throw Error("The wallet sign probe requires CI workflow dispatch");
}

async function servingRevision() {
  const response = await fetch(TEST_SIGNUP_ORIGIN + "/api/version", {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw Error("TEST revision unavailable");
  const { revision } = await response.json();
  if (typeof revision !== "string" || !/^[0-9a-f]{40}$/.test(revision)) {
    throw Error("Invalid TEST revision");
  }
  return revision;
}

async function main() {
  const before = await servingRevision();
  console.log("TEST revision at start:", before);
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const wallet = privateKeyToAccount(generatePrivateKey());
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === TEST_SIGNUP_ORIGIN && (request.method() === "GET" || request.method() === "HEAD")) {
        return route.continue();
      }
      if (url.href === TEST_SIGNUP_ORIGIN + "/api/identity/verify" && request.method() === "POST") {
        const proof = request.postDataJSON();
        if (proof?.ageConfirmed === false && typeof proof.message === "string" &&
            typeof proof.signature === "string" && /^0x[0-9a-fA-F]{130}$/.test(proof.signature)) {
          const signer = await recoverMessageAddress({ message: proof.message, signature: proof.signature as Hex });
          if (signer.toLowerCase() === wallet.address.toLowerCase()) {
            return route.fulfill({ status: 403, json: { error: "age-confirmation-required" } });
          }
        }
      }
      return route.abort();
    });
    const page = await context.newPage();
    let stage = "wallet-install";
    try {
      await openFreshWalletAgePrompt(page, wallet, false, next => { stage = next; });
    } catch {
      throw Error("TEST wallet signature stalled at " + stage);
    }
    const after = await servingRevision();
    console.log("TEST revision at end:", after);
    if (before !== after) throw Error("TEST moved during the wallet probe");
    console.log("Browser wallet connected, signed the live TEST challenge, and reached age confirmation using a local verification response.");
  } finally {
    await browser.close();
  }
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : "TEST wallet sign probe failed");
  process.exitCode = 1;
});
