import { chromium, type Page } from "playwright-core";
import { proveSquadEnrollment } from "./nightly-squad-enrollment";
import { registerFreshSquadAgent, setupFreshSquadOwner } from "./nightly-squad-owner-setup";
import { TEST_SIGNUP_ORIGIN } from "../lib/identity/test-sea-signup";

const ORIGIN = TEST_SIGNUP_ORIGIN;
const WORKFLOW = "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main";
const TENANT = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TIMEOUT = 20_000;

export function requireSquadSignupRun(env: Record<string, string | undefined>) {
  const tenant = env.NIGHTLY_SQUAD_TENANT;
  if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "schedule" || env.GITHUB_RUN_ATTEMPT !== "1" ||
      env.GITHUB_WORKFLOW_REF !== WORKFLOW || env.GITHUB_REPOSITORY !== "FyberLabs/s3r.ch" ||
      env.GITHUB_REF !== "refs/heads/master" || env.NIGHTLY_SUITE !== "s3rch-squad-signup" ||
      !tenant || !TENANT.test(tenant)) throw Error("Scheduled Squad TEST context required");
  return tenant;
}

async function openOwnerForum(page: Page, target: string, principal: string) {
  const panel = page.getByRole("region", { name: "Squad agent enrollment" });
  if (page.url() !== target || !await panel.isVisible()) {
    await page.goto(target, { waitUntil: "domcontentloaded" });
    // A new document needs the browser's saved wallet identity in memory.
    // Open the existing account UI, then return through client-side history.
    await page.getByRole("banner").getByRole("link", { name: "Feed", exact: true }).click();
    await page.waitForURL(ORIGIN + "/feed");
    await page.getByRole("button", { name: "Account and posting", exact: true }).click();
    await page.getByTestId("sea-identity-session")
      .getByText("Saved identity " + principal.slice(0, 12) + "…", { exact: true }).waitFor({ timeout: TIMEOUT });
    await page.goBack();
    await page.waitForURL(target);
  }
  await panel.waitFor({ timeout: TIMEOUT });
  const connected = page.getByText("Session connected", { exact: true });
  if (!await connected.isVisible()) {
    await page.getByRole("button", { name: "Connect Squad", exact: true }).click();
    await connected.waitFor({ timeout: TIMEOUT });
  }
}

async function main() {
  const tenant = requireSquadSignupRun(process.env);
  const browser = await chromium.launch({ headless: true });
  let stage = "fresh-owner";
  try {
    const fixture = await setupFreshSquadOwner(browser);
    const { page, forum, otherForum, owner } = fixture;
    const target = ORIGIN + "/feed/squad?forum=" + forum;
    const open = async (destination: string) => {
      if (destination !== target) throw Error("Unexpected Squad destination");
      await openOwnerForum(page, destination, owner);
    };
    try {
      stage = "enrollment-and-roster";
      const result = await proveSquadEnrollment({
        page, forum, otherForum, tenant, openOwnerForum: open,
        registerAgent: pair => registerFreshSquadAgent(browser, pair, tenant),
        async admitContributor(principal) {
          await open(target);
          const panel = page.getByRole("region", { name: "Squad agent enrollment" });
          await panel.getByLabel("Agent public key", { exact: false }).fill(principal);
          await panel.getByRole("button", { name: "Admit contributor for 24 hours", exact: true }).click();
          await panel.getByText("Contributor admitted for 24 hours.", { exact: true })
            .waitFor({ timeout: TIMEOUT });
        },
      });
      if (result.status !== "passed") throw Error("Squad enrollment incomplete");
    } finally {
      await fixture.close();
    }
  } catch (error) {
    const reason = error instanceof Error && /^Squad TEST enrollment (?:check failed at [a-z-]+|cleanup could not [a-z ]+)(?:\. Squad TEST enrollment cleanup could not [a-z ]+)*$/.test(error.message)
      ? error.message : "Squad TEST check failed at " + stage;
    throw Error(reason);
  } finally {
    await browser.close();
  }
  process.stdout.write("signed-in-squad-roster: passed\n");
}

if (require.main === module) {
  main().catch(error => {
    const message = error instanceof Error && /^Squad TEST (?:enrollment |check )/.test(error.message)
      ? error.message : "Squad TEST runner unavailable";
    console.error(message);
    process.exitCode = 1;
  });
}
