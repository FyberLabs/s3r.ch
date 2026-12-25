import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright-core";
import { decodeJwt } from "jose";
import { readBoundedIdentityJson } from "../lib/identity/bounded-json";
import { isForumObjectId, isSeaPubkey } from "../lib/identity/forum-check";
import type { TestSquadAgentRole } from "../lib/identity/test-sea-signup";
import { LOCAL_SQUAD_ARTIFACT_SCOPES, SQUAD_AGENT_SCOPE, VISOR_COMPANION_AGENT_SCOPE } from "../lib/squad-agent-enrollment";
import { agentEndpoint, generateSquadAgentKey, openSquadAgentIdentity } from "../lib/squad-agent-identity";
import { parseLocalSquadArtifact, type LocalArtifact } from "../lib/squad-local-artifact";
import { openLocalSquadArtifactPublisher } from "../lib/squad-local-reporter";
import { proveSquadPricing } from "./nightly-squad-pricing";
import type {
  VisorCompanionMemberRequest, VisorCompanionResolveResponse, VisorRosterMember,
} from "../lib/visor-companion-squad";

const ORIGIN = "https://test.s3r.ch";
const BROWSER_TIMEOUT = 12_000;
const ROSTER_TIMEOUT = 45_000; // Allow for the open Squad's 15-second refresh interval.
const HTTP_TIMEOUT = 12_000;

export type SquadEnrollmentCase = "visor-roster-rendered" | "visor-companion-removed" |
  "squad-task-resumed" | "revoked-squad-task-resume-refused" |
  "squad-artifact-published" | "revoked-squad-artifact-write-refused" |
  "squad-pricing-workbook-revised" | "squad-html-preview-revised";

type Journey = Readonly<{
  page: Page;
  forum: string;
  otherForum: string;
  tenant: string;
  machineId: string;
  registerAgent: (role: TestSquadAgentRole, pairFile: string, principal: string) => Promise<void>;
  recordCase: (name: SquadEnrollmentCase) => void;
  // The owner journey must admit the fresh public key through the product.
  admitContributor: (principal: string) => Promise<void>;
  // Reopen the forum through the owner's existing browser session and unlock flow.
  openOwnerForum: (target: string) => Promise<void>;
}>;

async function post(path: string, body: object, bearer?: string) {
  return fetch(path === "challenge" ? agentEndpoint(process.env.SQUAD_AGENT_AUTH_URL, "challenge") : ORIGIN + path, {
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

function requireSquadAgentClaims(token: string, agent: string, delegationId: string,
  scopes: readonly string[]) {
  let claims: ReturnType<typeof decodeJwt>;
  try { claims = decodeJwt(token); }
  catch { throw Error("Unexpected Squad bearer claims"); }
  const claimedScopes = claims.scopes;
  if (claims.iss !== ORIGIN || claims.aud !== ORIGIN || claims.agent !== agent ||
      claims.delegationId !== delegationId || typeof claims.sub !== "string" || !isSeaPubkey(claims.sub) ||
      claims.sub === agent || !Array.isArray(claimedScopes) ||
      claimedScopes.length !== scopes.length || scopes.some((scope, index) => claimedScopes[index] !== scope)) {
    throw Error("Unexpected Squad bearer claims");
  }
  return claims.sub;
}

export function requireSquadNestClaims(token: string, agent: string, delegationId: string) {
  return requireSquadAgentClaims(token, agent, delegationId, [VISOR_COMPANION_AGENT_SCOPE]);
}

export async function requireSquadResponse(response: Response, status: number, error: string) {
  if (response.status !== status) {
    await response.body?.cancel();
    throw Error("Unexpected Squad response status");
  }
  const body = await response.json();
  if (body?.error !== error) throw Error("Unexpected Squad refusal");
}

type RosterWrite = Pick<VisorCompanionResolveResponse, "forumId" | "owner" | "destination" | "setId" | "setGeneration"> & {
  members: readonly VisorRosterMember[];
};

export async function requireSquadRosterWrite(response: Response, expected: RosterWrite) {
  if (response.status !== 200 ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    await response.body?.cancel();
    throw Error("Squad roster write refused");
  }
  const body = await readBoundedIdentityJson(response, 65_536, AbortSignal.timeout(HTTP_TIMEOUT)) as
    Partial<VisorCompanionResolveResponse> | null;
  const roster = body?.roster;
  if (body?.version !== 1 || body.forumId !== expected.forumId || body.owner !== expected.owner ||
      body.destination !== expected.destination || body.setId !== expected.setId ||
      body.setGeneration !== expected.setGeneration || !Array.isArray(roster) ||
      roster.length !== expected.members.length ||
      !expected.members.every(member => roster.some(row =>
        row?.principal === member.principal && row.role === member.role))) {
    throw Error("Unexpected Squad roster write result");
  }
}

type TaskHandoff = Readonly<{
  taskId: string;
  taskRevision: number;
  nodeId: string;
  title: string;
  outcome: string;
  source: string;
  note: string;
  owner: string;
  from: string;
  agent: string;
  operation: "handoff" | "assign";
}>;

export async function requireSquadTaskResume(response: Response, task: TaskHandoff, savedCursor?: number) {
  if (response.status !== 200) {
    await response.body?.cancel();
    throw Error("Squad task resume refused");
  }
  const body = await readBoundedIdentityJson(response, 65_536, AbortSignal.timeout(HTTP_TIMEOUT)) as {
    taskId?: unknown; taskRevision?: number; cursor?: number; changed?: boolean; owner?: string; delegate?: string; outcome?: string;
    branch?: { id: string; parentId: string | null; title: string }[]; sources?: string[];
    handoff?: { taskId: string; actor: string; from: string; to: string; operation: string; note: string; cursor: number };
  } | null;
  const cursor = body?.cursor;
  if (body?.taskId !== task.taskId || typeof cursor !== "number" || !Number.isSafeInteger(cursor) || cursor <= 0)
    throw Error("Unexpected Squad resume task or cursor");

  if (savedCursor !== undefined) {
    if (body.changed !== false || cursor !== savedCursor || Object.keys(body).length !== 3)
      throw Error("Unexpected Squad resume checkpoint");
    return cursor;
  }

  const branch = body.branch, sources = body.sources, handoff = body.handoff;
  if (body.changed !== true || body.taskRevision !== task.taskRevision ||
      body.owner !== task.agent || body.delegate !== task.agent || body.outcome !== task.outcome ||
      !Array.isArray(branch) || branch.length !== 1 || branch[0]?.id !== task.nodeId || branch[0].parentId !== null ||
      branch[0].title !== task.title || !Array.isArray(sources) || sources.length !== 1 || sources[0] !== task.source ||
      handoff?.taskId !== task.taskId || handoff.actor !== task.owner || handoff.from !== task.from ||
      handoff.to !== task.agent || handoff.operation !== task.operation || handoff.note !== task.note ||
      handoff.cursor !== cursor) {
    throw Error("Unexpected Squad resume handoff");
  }
  return cursor;
}

function ownerProjectWriter(page: Page, forum: string) {
  return async (body: object) => {
    const response = await page.request.post(ORIGIN + "/api/squad/" + forum + "/project", {
      data: { ...body, forum }, headers: { Origin: ORIGIN }, maxRedirects: 0, timeout: HTTP_TIMEOUT,
    });
    try {
      if (response.status() !== 200) throw Error("Squad task setup refused");
    } finally {
      await response.dispose();
    }
  };
}

function publishLocalArtifact(identityFile: string, taskRevision: number) {
  const publisher = openLocalSquadArtifactPublisher(identityFile);
  return (artifact: LocalArtifact) =>
    publisher({ version: 1, taskRevision, artifact }, AbortSignal.timeout(20_000));
}

async function requireOwnerBrief(page: Page, endpoint: string, forum: string, task: TaskHandoff,
  draft: { artifactId: string; revisionId: string; markdown: string }) {
  const response = await page.request.post(ORIGIN + endpoint, {
    data: { action: "brief-read", forum, taskId: task.taskId, revisionId: draft.revisionId },
    headers: { Origin: ORIGIN }, maxRedirects: 0, timeout: HTTP_TIMEOUT,
  });
  try {
    if (response.status() !== 200) throw Error("Owner brief read refused");
    const { brief } = await response.json();
    if (brief?.id !== draft.artifactId || brief.taskId !== task.taskId ||
        brief.selected?.id !== draft.revisionId || brief.selected.author !== task.agent ||
        brief.selected.markdown !== draft.markdown || brief.selected.run !== null ||
        !Array.isArray(brief.selected.sources) || brief.selected.sources.length !== 1 ||
        brief.selected.sources[0] !== task.source) throw Error("Unexpected published brief revision");
  } finally {
    await response.dispose();
  }
}

/**
 * Product-owned step for the canonical scheduled fresh signup journey.
 * The caller supplies its live browser with the fresh owner signed in and
 * provides the product action that adds this run's fresh agents as members.
 * This step never prints keys, requests, or bearer claims.
 */
export async function proveSquadEnrollment({
  page, forum, otherForum, tenant, machineId, registerAgent, recordCase, admitContributor, openOwnerForum,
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
  const approvals = new Set<string>();
  const grantRow = (principal: string) => panel.getByRole("listitem").filter({ hasText: principal });
  const revokedRow = (principal: string) => grantRow(principal).getByText(principal + " · revoked", { exact: true });
  let failure: string | undefined;
  let clearRoster: (() => Promise<void>) | undefined;

  async function enrollAgent(role: TestSquadAgentRole) {
    const pairFile = join(directory, role + ".json");
    stage = role + "-key";
    const principal = await generateSquadAgentKey(pairFile);
    stage = role + "-registration";
    await registerAgent(role, pairFile, principal);
    stage = role + "-admission";
    await admitContributor(principal);
    stage = role + "-approval";
    await panel.getByLabel("Agent public key", { exact: false }).fill(principal, { timeout: BROWSER_TIMEOUT });
    await panel.getByLabel("Allow this agent to resolve the Visor nest forum")
      .setChecked(role === "agent", { timeout: BROWSER_TIMEOUT });
    await panel.getByLabel("Allow artifact drafts on tasks assigned to this agent").check({ timeout: BROWSER_TIMEOUT });
    approvals.add(principal);
    await panel.getByRole("button", { name: "Approve for 24 hours" }).click({ timeout: BROWSER_TIMEOUT });
    const row = grantRow(principal);
    await row.getByRole("button", { name: "Revoke" }).waitFor({ timeout: BROWSER_TIMEOUT });
    const delegationId = (await row.locator("code").innerText({ timeout: BROWSER_TIMEOUT })).trim();
    if (!/^[a-f0-9]{64}$/.test(delegationId)) throw Error("Invalid delegation ID");
    const identityFile = join(directory, role + "-identity.json");
    await writeFile(identityFile, JSON.stringify({ version: 1, origin: ORIGIN, forum, pairFile, delegationId, authUrl: process.env.SQUAD_AGENT_AUTH_URL }),
      { mode: 0o600, flag: "wx" });
    return { principal, delegationId, identityFile };
  }

  async function revokeAgent(principal: string) {
    await grantRow(principal).getByRole("button", { name: "Revoke" }).click({ timeout: BROWSER_TIMEOUT });
    await revokedRow(principal).waitFor({ timeout: BROWSER_TIMEOUT });
    approvals.delete(principal);
  }

  try {
    stage = "owner-navigation";
    await openOwnerForum(target);
    if (page.url() !== target) throw Error("Squad page moved");
    const { principal: agent, delegationId, identityFile } = await enrollAgent("agent");
    const successor = await enrollAgent("successor-agent");
    if (successor.principal === agent || successor.delegationId === delegationId) throw Error("Expected distinct Squad agents");

    stage = "agent-bearer";
    const visorScopes = VISOR_COMPANION_AGENT_SCOPE;
    const bearer = await openSquadAgentIdentity(identityFile).session(undefined, visorScopes);
    const owner = requireSquadNestClaims(bearer, agent, delegationId);

    const resolver = "/api/squad/" + forum + "/visor-companion";
    const coordinates = { tenant, machineId, setId: randomUUID(), setGeneration: randomUUID() };
    const request = (members: readonly VisorCompanionMemberRequest[]) => ({
      version: 1, ...coordinates, evaluatedAt: Math.floor(Date.now() / 1000), members,
    });
    const writeRoster = async (members: readonly VisorCompanionMemberRequest[]) => {
      // A scope-or-time conflict can occur when the authority read crosses a clock tick.
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await post(resolver, request(members), bearer);
        if (response.status === 409) {
          await requireSquadResponse(response, 409, "scope-or-time");
          continue;
        }
        await requireSquadRosterWrite(response, { ...coordinates, forumId: forum, owner, destination: target, members });
        return;
      }
      throw Error("Squad roster write did not meet the time fence");
    };

    stage = "visor-roster-write";
    const companions = [agent, successor.principal].map(principal => ({
      principal, role: "companion" as const, companion: randomUUID(), session: randomUUID(), generation: randomUUID(),
    }));
    const external = { principal: owner, role: "external" as const };
    clearRoster = () => writeRoster([]);
    await writeRoster([...companions, external]);

    stage = "visor-roster-render";
    const roster = page.getByRole("region", { name: "Visor participants", exact: true });
    const visible = { state: "visible", timeout: ROSTER_TIMEOUT } as const;
    await Promise.all([
      ...companions.map(({ principal }) =>
        roster.getByTitle(principal, { exact: true }).getByText("Companion", { exact: true }).waitFor(visible)),
      roster.getByTitle(owner, { exact: true }).getByText("External participant", { exact: true }).waitFor(visible),
    ]);

    recordCase("visor-roster-rendered");

    stage = "signed-in-roster-response";
    const readStarted = new Date().toISOString();
    const binding = await page.evaluate(async ({ forum, expected, timeout }) => {
      const response = await fetch("/api/squad/" + encodeURIComponent(forum) + "/visor-roster", {
        mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) throw Error("Signed-in roster read failed");
      const body = await response.json();
      if (body?.forum !== forum || !Array.isArray(body.members) || body.members.length !== expected.length ||
          !expected.every(member => body.members.some((row: VisorRosterMember) =>
            row?.principal === member.principal && row.role === member.role))) {
        throw Error("Signed-in roster members differ");
      }
      return response.headers.get("X-S3RCH-Roster-Binding");
    }, { forum, expected: [...companions.map(({ principal, role }) => ({ principal, role })), external],
      timeout: HTTP_TIMEOUT });
    if (binding === "dedicated") {
      console.log("Signed-in TEST Squad roster returned the exact fixture members via the dedicated binding",
        readStarted, new Date().toISOString());
    } else if (binding !== null) {
      throw Error("Unexpected signed-in roster binding");
    }

    stage = "visor-companion-removal";
    await writeRoster([external]);
    // Keep the same page open. A failed roster read would hide both rows.
    await roster.filter({ hasNot: page.getByTitle(agent, { exact: true }) })
      .filter({ hasNot: page.getByTitle(successor.principal, { exact: true }) })
      .getByTitle(owner, { exact: true }).getByText("External participant", { exact: true }).waitFor(visible);
    if (page.url() !== target) throw Error("Squad page moved");
    recordCase("visor-companion-removed");

    stage = "visor-roster-cleanup";
    await clearRoster();
    clearRoster = undefined;

    stage = "other-forum-refusal";
    const challenge = { delegationId, scopes: [VISOR_COMPANION_AGENT_SCOPE] };
    await requireSquadResponse(await post("challenge", { ...challenge, forum: otherForum }), 403, "delegation");

    stage = "local-task-handoff";
    const project = "/api/squad/" + forum + "/project";
    const write = ownerProjectWriter(page, forum);
    const task: TaskHandoff = {
      taskId: randomUUID(), taskRevision: 1, nodeId: randomUUID(), title: "Scheduled Squad source branch",
      outcome: "Review the scheduled Squad handoff", source: ORIGIN + "/features/groups",
      note: "Review the source before drafting the next update.", owner, from: owner, agent, operation: "handoff",
    };
    await write({ action: "node", id: task.nodeId, parentId: null, title: task.title, cursor: 0 });
    await write({ action: "create-task", id: task.taskId, nodeId: task.nodeId, outcome: task.outcome,
      issue: null, label: "pricing", sources: [task.source] });
    await write({ action: "task-transition", operation: task.operation, target: agent,
      taskId: task.taskId, taskRevision: 0, note: task.note });

    stage = "local-task-context";
    const readBearer = await openSquadAgentIdentity(identityFile).session();
    if (requireSquadAgentClaims(readBearer, agent, delegationId, [SQUAD_AGENT_SCOPE]) !== owner)
      throw Error("Squad task bearer changed owner");
    const resume = { action: "resume", forum, taskId: task.taskId, since: 0 };
    const cursor = await requireSquadTaskResume(await post(project, resume, readBearer), task);

    stage = "local-task-resume";
    // Reopen the saved identity and exchange a fresh bearer without reusing the first client.
    const resumedBearer = await openSquadAgentIdentity(identityFile).session();
    if (requireSquadAgentClaims(resumedBearer, agent, delegationId, [SQUAD_AGENT_SCOPE]) !== owner)
      throw Error("Squad task bearer changed owner");
    const checkpoint = { ...resume, since: cursor };
    await requireSquadTaskResume(await post(project, checkpoint, resumedBearer), task, cursor);

    stage = "local-artifact-publication";
    const artifact = parseLocalSquadArtifact({ kind: "brief", draft: {
      taskId: task.taskId, artifactId: randomUUID(), revisionId: randomUUID(), base: null,
      markdown: "# Scheduled Squad brief\n10 seats for 30 days.",
    } });
    if (artifact?.kind !== "brief") throw Error("Invalid scheduled brief");
    const publish = publishLocalArtifact(identityFile, task.taskRevision);
    await publish(artifact);
    await requireOwnerBrief(page, project, forum, task, artifact.draft);
    recordCase("squad-artifact-published");

    const nextTask: TaskHandoff = {
      ...task, taskRevision: task.taskRevision + 1, from: agent, agent: successor.principal, operation: "assign",
      note: "Use the saved brief and revised workbook to publish the successor preview.",
    };
    const successorIdentity = openSquadAgentIdentity(successor.identityFile);
    stage = "local-pricing-and-preview";
    const successorPreview = await proveSquadPricing({
      page, forum, brief: artifact.draft, owner, agent, publish, recordCase,
      async handoff() {
        stage = "successor-task-assignment";
        await write({ action: "task-transition", taskId: task.taskId, taskRevision: task.taskRevision,
          operation: nextTask.operation, target: nextTask.agent, note: nextTask.note });
        await requireSquadResponse(await post(project, checkpoint, resumedBearer), 404, "task");

        stage = "successor-task-resume";
        const token = await successorIdentity.session();
        if (requireSquadAgentClaims(token, nextTask.agent, successor.delegationId, [SQUAD_AGENT_SCOPE]) !== owner)
          throw Error("Squad successor bearer changed owner");
        const nextCursor = await requireSquadTaskResume(await post(project, checkpoint, token), nextTask);
        if (nextCursor <= cursor) throw Error("Squad successor did not advance the saved cursor");
        await requireSquadTaskResume(await post(project, { ...resume, since: nextCursor }, token), nextTask, nextCursor);
        recordCase("squad-task-resumed");

        stage = "successor-preview-publication";
        return { agent: nextTask.agent, publish: publishLocalArtifact(successor.identityFile, nextTask.taskRevision) };
      },
    });

    stage = "owner-revocation";
    const revocableRosterBearer = await openSquadAgentIdentity(identityFile).session(undefined, visorScopes);
    if (requireSquadNestClaims(revocableRosterBearer, agent, delegationId) !== owner)
      throw Error("Squad roster bearer changed owner");
    await revokeAgent(agent);
    stage = "revoked-agent-refusal";
    await requireSquadResponse(await post("challenge", { ...challenge, forum }), 403, "delegation");
    await requireSquadResponse(await post(resolver, request([]), revocableRosterBearer), 403, "authentication");

    stage = "successor-revocation";
    const successorReadBearer = await successorIdentity.session();
    const successorWriteBearer = await successorIdentity.session(undefined, LOCAL_SQUAD_ARTIFACT_SCOPES);
    if (requireSquadAgentClaims(successorReadBearer, nextTask.agent, successor.delegationId, [SQUAD_AGENT_SCOPE]) !== owner ||
        requireSquadAgentClaims(successorWriteBearer, nextTask.agent, successor.delegationId, LOCAL_SQUAD_ARTIFACT_SCOPES) !== owner)
      throw Error("Squad successor bearer changed owner");
    const publication = { action: "local-artifact", forum, taskRevision: nextTask.taskRevision, artifact: successorPreview,
      signature: successorIdentity.signLocalArtifact(successorPreview, nextTask.taskRevision) };
    await revokeAgent(nextTask.agent);

    stage = "revoked-task-resume";
    const expiry = decodeJwt(successorReadBearer).exp;
    if (typeof expiry !== "number" || expiry <= Date.now() / 1000 + HTTP_TIMEOUT / 1000)
      throw Error("Squad task bearer expired before revocation could be verified");
    await requireSquadResponse(await post(project, checkpoint, successorReadBearer), 403, "project-unavailable");
    recordCase("revoked-squad-task-resume-refused");

    stage = "revoked-artifact-publication";
    const writeExpiry = decodeJwt(successorWriteBearer).exp;
    if (typeof writeExpiry !== "number" || writeExpiry <= Date.now() / 1000 + HTTP_TIMEOUT / 1000)
      throw Error("Squad artifact bearer expired before revocation could be verified");
    await requireSquadResponse(await post(project, publication, successorWriteBearer), 403, "project-unavailable");
    recordCase("revoked-squad-artifact-write-refused");
  } catch {
    failure = "Squad TEST enrollment check failed at " + stage;
  }

  if (clearRoster) {
    try {
      await clearRoster();
    } catch {
      failure = [failure, "Squad TEST enrollment cleanup could not confirm the Visor roster was cleared"]
        .filter(Boolean).join(". ");
    }
  }
  for (const principal of approvals) {
    try {
      const row = grantRow(principal);
      const revoke = row.getByRole("button", { name: "Revoke" });
      // Re-read after an uncertain approval. A first read can precede commit.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await delay(2_000);
        await openOwnerForum(target);
        if (page.url() !== target) throw Error("Squad page moved");
        await panel.waitFor({ timeout: BROWSER_TIMEOUT });
        if (await revoke.count()) await revoke.click({ timeout: BROWSER_TIMEOUT });
        if (await row.count()) {
          await revokedRow(principal).waitFor({ timeout: BROWSER_TIMEOUT });
          approvals.delete(principal);
          break;
        }
      }
      if (approvals.has(principal)) throw Error("Approval outcome uncertain");
    } catch {
      failure = [failure, "Squad TEST enrollment cleanup could not confirm revocation"].filter(Boolean).join(". ");
    }
  }
  try {
    await rm(directory, { recursive: true, force: true });
  } catch {
    failure = [failure, "Squad TEST enrollment could not remove the private agent directory"].filter(Boolean).join(". ");
  }
  if (failure) throw Error(failure);
  return { case: "squad-enrollment-bearer-revocation", status: "passed" } as const;
}
