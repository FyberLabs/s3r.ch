import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright-core";
import { decodeJwt } from "jose";
import { isForumObjectId } from "../lib/identity/forum-check";
import { VISOR_COMPANION_AGENT_SCOPE } from "../lib/squad-agent-enrollment";
import { generateSquadAgentKey, openSquadAgentIdentity } from "../lib/squad-agent-identity";

const ORIGIN = "https://test.s3r.ch";
const BROWSER_TIMEOUT = 12_000;
const HTTP_TIMEOUT = 12_000;

type Journey = Readonly<{
  page: Page;
  forum: string;
  otherForum: string;
  tenant: string;
  // The owner journey must admit the fresh public key through the product.
  admitContributor: (principal: string) => Promise<void>;
  // Reopen the forum through the owner's existing browser session and unlock flow.
  openOwnerForum: (target: string) => Promise<void>;
}>;

async function post(path: string, body: object, bearer?: string) {
  return fetch(ORIGIN + path, {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(HTTP_TIMEOUT),
    headers: {
      "Content-Type": "application/json",
      ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
    },
    body: JSON.stringify(body),
  });
}

export function requireSquadNestClaims(token: string, agent: string, delegationId: string) {
  let claims: ReturnType<typeof decodeJwt>;
  try { claims = decodeJwt(token); }
  catch { throw Error("Unexpected Squad bearer claims"); }
  if (claims.iss !== ORIGIN || claims.aud !== ORIGIN || claims.agent !== agent ||
      claims.delegationId !== delegationId || !Array.isArray(claims.scopes) ||
      claims.scopes.length !== 1 || claims.scopes[0] !== VISOR_COMPANION_AGENT_SCOPE) {
    throw Error("Unexpected Squad bearer claims");
  }
}

export async function requireSquadResponse(response: Response, status: number, error: string) {
  if (response.status !== status) {
    await response.body?.cancel();
    throw Error("Unexpected Squad response status");
  }
  const body = await response.json();
  if (body?.error !== error) throw Error("Unexpected Squad refusal");
}

/**
 * Product-owned step for the canonical scheduled fresh signup journey.
 * The caller supplies its live browser with the fresh owner signed in and
 * provides the product action that adds this run's fresh agent as a member.
 * This step never prints keys, requests, or bearer claims.
 */
export async function proveSquadEnrollment({
  page, forum, otherForum, tenant, admitContributor, openOwnerForum,
}: Journey) {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.NIGHTLY_SUITE !== "s3rch-squad-signup" ||
      new URL(page.url()).origin !== ORIGIN ||
      forum === otherForum || !isForumObjectId(forum, "forum") || !isForumObjectId(otherForum, "forum") ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(tenant)) {
    throw Error("Canonical Squad TEST journey required");
  }

  const directory = await mkdtemp(join(tmpdir(), "squad-enrollment-"));
  const target = ORIGIN + "/feed/squad?forum=" + forum;
  const panel = page.getByRole("region", { name: "Squad agent enrollment" });
  let stage = "agent-key";
  let approvalAttempted = false;
  let revokeConfirmed = false;
  let principal: string | undefined;
  let failure: string | undefined;
  try {
    const pairFile = join(directory, "agent.json");
    const agent = await generateSquadAgentKey(pairFile);
    principal = agent;
    const row = panel.getByRole("listitem").filter({ hasText: agent });
    stage = "contributor-admission";
    await admitContributor(agent);
    stage = "owner-approval";
    await openOwnerForum(target);
    if (page.url() !== target) throw Error("Squad page moved");
    await panel.getByLabel("Agent public key", { exact: false }).fill(agent, { timeout: BROWSER_TIMEOUT });
    await panel.getByLabel("Allow this agent to resolve the Visor nest forum").check({ timeout: BROWSER_TIMEOUT });
    approvalAttempted = true;
    await panel.getByRole("button", { name: "Approve for 24 hours" }).click({ timeout: BROWSER_TIMEOUT });
    await row.getByRole("button", { name: "Revoke" }).waitFor({ timeout: BROWSER_TIMEOUT });
    const delegationId = (await row.locator("code").innerText({ timeout: BROWSER_TIMEOUT })).trim();
    if (!/^[a-f0-9]{64}$/.test(delegationId)) throw Error("Invalid delegation ID");

    stage = "agent-bearer";
    const identityFile = join(directory, "identity.json");
    await writeFile(identityFile, JSON.stringify({ version: 1, origin: ORIGIN, forum, pairFile, delegationId }),
      { mode: 0o600, flag: "wx" });
    const bearer = await openSquadAgentIdentity(identityFile).session(undefined, VISOR_COMPANION_AGENT_SCOPE);
    requireSquadNestClaims(bearer, agent, delegationId);

    // The resolver authenticates before applying its time fence. A stale
    // evaluation proves the bearer reached that fence without reserving a set.
    stage = "resolver-admission";
    const resolver = "/api/squad/" + forum + "/visor-companion";
    const probe = {
      version: 1, evaluatedAt: Math.floor(Date.now() / 1000) - 3600, tenant,
      machineId: randomUUID(), setId: randomUUID(), setGeneration: randomUUID(), members: [],
    };
    await requireSquadResponse(await post(resolver, probe, bearer), 409, "scope-or-time");

    stage = "other-forum-refusal";
    const challenge = { delegationId, scopes: [VISOR_COMPANION_AGENT_SCOPE] };
    await requireSquadResponse(await post("/api/identity/agent/challenge", { ...challenge, forum: otherForum }), 403, "delegation");

    stage = "owner-revocation";
    await row.getByRole("button", { name: "Revoke" }).click({ timeout: BROWSER_TIMEOUT });
    await row.getByText(agent + " · revoked", { exact: true }).waitFor({ timeout: BROWSER_TIMEOUT });
    revokeConfirmed = true;

    stage = "revoked-agent-refusal";
    await requireSquadResponse(await post("/api/identity/agent/challenge", { ...challenge, forum }), 403, "delegation");
    await requireSquadResponse(await post(resolver, probe, bearer), 403, "authentication");
  } catch {
    failure = "Squad TEST enrollment check failed at " + stage;
  }

  if (approvalAttempted && !revokeConfirmed && principal) {
    try {
      const row = panel.getByRole("listitem").filter({ hasText: principal });
      const revoke = row.getByRole("button", { name: "Revoke" });
      const revoked = row.getByText(principal + " · revoked", { exact: true });
      // Re-read after an uncertain approval. A first read can precede commit.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await delay(2_000);
        await openOwnerForum(target);
        if (page.url() !== target) throw Error("Squad page moved");
        await panel.waitFor({ timeout: BROWSER_TIMEOUT });
        if (await revoke.count()) await revoke.click({ timeout: BROWSER_TIMEOUT });
        if (await row.count()) {
          await revoked.waitFor({ timeout: BROWSER_TIMEOUT });
          revokeConfirmed = true;
          break;
        }
      }
      if (!revokeConfirmed) throw Error("Approval outcome uncertain");
    } catch {
      failure = "Squad TEST enrollment cleanup could not confirm revocation";
    }
  }
  try {
    await rm(directory, { recursive: true, force: true });
  } catch {
    failure = "Squad TEST enrollment could not remove the private agent directory";
  }
  if (failure) throw Error(failure);
  return { case: "squad-enrollment-bearer-revocation", status: "passed" } as const;
}
