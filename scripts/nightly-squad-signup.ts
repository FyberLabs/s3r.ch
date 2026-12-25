import { writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { chromium } from "playwright-core";
import { TEST_SIGNUP_ORIGIN } from "../lib/identity/test-sea-signup";
import { testSquadFixtureToken, testSquadMachineId } from "../lib/identity/test-squad-fixture-token";
import { readPrivateBotFile } from "../lib/forum-bot-local-access";
import { proveSquadEnrollment } from "./nightly-squad-enrollment";
import { registerFreshSquadAgent, setupFreshSquadOwner } from "./nightly-squad-owner-setup";

const SUITE = "s3rch-squad-signup";
const CASES = ["fresh-owner-squads", "visor-roster-rendered", "visor-companion-removed",
  "squad-task-resumed", "squad-artifact-published", "squad-pricing-workbook-revised", "squad-html-preview-revised",
  "revoked-squad-task-resume-refused",
  "revoked-squad-artifact-write-refused", "squad-enrollment-bearer-revocation", "browser-cleanup"] as const;
type Case = (typeof CASES)[number];

async function run() {
  const { GITHUB_ACTIONS, GITHUB_EVENT_NAME, GITHUB_WORKFLOW_REF,
    NIGHTLY_SUITE, TEST_EVIDENCE_DIR, NIGHTLY_SQUAD_FIXTURE_FILE } = process.env;
  const [tenant] = process.argv.slice(2);
  if (GITHUB_ACTIONS !== "true" || GITHUB_EVENT_NAME !== "schedule" ||
      GITHUB_WORKFLOW_REF !== "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main" ||
      NIGHTLY_SUITE !== SUITE || !TEST_EVIDENCE_DIR || !isAbsolute(TEST_EVIDENCE_DIR) ||
      !NIGHTLY_SQUAD_FIXTURE_FILE || !isAbsolute(NIGHTLY_SQUAD_FIXTURE_FILE) ||
      !tenant || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(tenant) || process.argv.length !== 3) {
    throw Error("Scheduled Squad signup context required");
  }

  const fixture = readPrivateBotFile(NIGHTLY_SQUAD_FIXTURE_FILE, 128).toString("ascii");
  const binding = testSquadFixtureToken(fixture);
  if (!binding || binding.until <= Math.floor(Date.now() / 1000)) throw Error("TEST Squad fixture unavailable");
  const machineId = testSquadMachineId(binding.id);
  const passed = new Set<Case>();
  let enrollmentFailed = false;
  try {
    const browser = await chromium.launch({ headless: true });
    try {
      const owner = await setupFreshSquadOwner(browser, tenant, fixture);
      try {
        passed.add("fresh-owner-squads");
        const { page } = owner;
        const panel = page.getByRole("region", { name: "Squad agent enrollment" });
        const result = await proveSquadEnrollment({
          ...owner, tenant, machineId,
          registerAgent: (role, pairFile, principal) =>
            registerFreshSquadAgent(browser, tenant, fixture, role, pairFile, principal),
          recordCase: name => { passed.add(name); },
          async openOwnerForum(target) {
            if (target !== `${TEST_SIGNUP_ORIGIN}/feed/squad?forum=${owner.forum}`) throw Error("Wrong owner forum");
            await page.evaluate(url => {
              history.pushState(null, "", url);
              window.dispatchEvent(new PopStateEvent("popstate"));
            }, target);
            await panel.waitFor({ state: "visible" });
          },
          async admitContributor(principal) {
            await panel.getByLabel("Agent public key", { exact: false }).fill(principal);
            await panel.getByRole("button", { name: "Admit contributor for 24 hours", exact: true }).click();
            await panel.getByRole("status").getByText("Contributor admitted for 24 hours.", { exact: true }).waitFor();
          },
        });
        passed.add(result.case);
      } finally {
        await owner.close();
      }
    } finally {
      await browser.close();
      passed.add("browser-cleanup");
    }
  } catch (error) {
    enrollmentFailed = true;
    // The enrollment step reports only a fixed stage. Browser failures can contain private data.
    if (error instanceof Error && /^Squad TEST (signup|enrollment) check failed at (?:[a-z-]{1,40}(?:-http-[1-5][0-9]{2})?|sea-register-submit-http-503-acl-(?:[1-5][0-9]{2}|no-response))$/.test(error.message)) {
      console.error(error.message);
    }
  }

  const rows = CASES.map(name => `<testcase classname="${SUITE}" name="${name}">` +
    (passed.has(name) ? "" : '<failure message="Check did not complete"/>') + "</testcase>");
  await writeFile(join(TEST_EVIDENCE_DIR, "squad-signup.xml"),
    `<testsuite name="${SUITE}">${rows.join("")}</testsuite>`, { flag: "wx", mode: 0o600 });
  if (enrollmentFailed || passed.size !== CASES.length) throw Error("Scheduled Squad signup did not complete");
}

run().catch(() => {
  console.error("Scheduled Squad signup did not complete.");
  process.exitCode = 1;
});
