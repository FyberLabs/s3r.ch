import { base64url, decodeJwt } from "jose";
import { lengthPrefixed, parsePrincipalId, signWithKeyring } from "sociacl-ids";
import { accessToken, currentSession } from "./identity/browser-login";
import { isSeaPubkey } from "./identity/forum-check";
import type { SeaPair } from "./identity/sea";
import { localIntent, type LocalTask } from "./squad-local-task";
import { activeDelegations, updateDelegation } from "./squad-static-delegation";
import { readSquadOwner } from "./squad-owner-journal";

const domain = "squad-plane-account-link-v1";
const uuid = (id: unknown): id is string => typeof id === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);

function sign(pair: SeaPair, fields: string[]) {
  const key = parsePrincipalId(pair.pub);
  const bytes = lengthPrefixed(fields);
  if (!key.ok || !bytes.ok) throw Error("Invalid owner statement");
  const secret = base64url.decode(pair.priv);
  try {
    const signature = signWithKeyring(secret, bytes.value, key.value);
    if (!signature.ok) throw Error("Invalid owner signature");
    return signature.value;
  } finally {
    secret.fill(0);
  }
}

type Context = {
  origin: string;
  tenant?: string;
  journal?: { scope: string; audience: string };
  session: () => { token: string; principal: string; key: string };
  verify: () => Promise<string>;
  send: typeof fetch;
};

export function ownerContext(squad: Parameters<typeof readSquadOwner>[0]): Context {
  return {
    journal: { scope: squad.scope, audience: location.origin },
    tenant: process.env.NEXT_PUBLIC_MEDIA_TENANT_ID,
    origin: process.env.NEXT_PUBLIC_SEA_AUTH_ORIGIN ?? "",
    session() {
      const session = currentSession();
      if (!session) throw Error("Sign in required");
      return { token: accessToken(), principal: session.principal, key: session.currentKey };
    },
    verify: () => readSquadOwner(squad),
    send: (input, init) => fetch(input, init),
  };
}

export function squadFailure(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  if (error.message === "No active delegation") return "No active delegation. Access may already be revoked.";
  return /^(Already approved|Owner changed|Roster changed|Current delegation required|Invalid assignment|Missing or invalid NEXT_PUBLIC_(SEA_AUTH_ORIGIN|MEDIA_TENANT_ID)|Owner request refused [(]HTTP [0-9]{3}[)])$/.test(error.message)
    ? error.message : fallback;
}

export function planeOwner(pair: SeaPair, forum: string, context: Context, signal: AbortSignal) {
  if (!URL.canParse(context.origin)) throw Error("Missing or invalid NEXT_PUBLIC_SEA_AUTH_ORIGIN");
  const base = new URL(context.origin);
  if (base.protocol !== "https:" || base.href !== base.origin + "/" ||
      base.origin === globalThis.location?.origin) throw Error("Missing or invalid NEXT_PUBLIC_SEA_AUTH_ORIGIN");
  const { token } = context.session();
  // These fields bind the request. Plane authenticates the token and the signed challenge.
  const claims = decodeJwt(token);
  const subject = claims.sub;
  if (!subject) throw Error("Owner session required");
  function signingTenant() {
    const tenant = context.tenant ?? claims["https://spanopticon.dev/tenant_id"] ?? claims.tenant_id;
    if (!uuid(tenant) || [claims.tenant_id, claims["https://spanopticon.dev/tenant_id"]]
        .some(value => value !== undefined && value !== tenant))
      throw Error("Missing or invalid NEXT_PUBLIC_MEDIA_TENANT_ID");
    return tenant;
  }
  function current() {
    signal.throwIfAborted();
    const session = context.session();
    if (session.token !== token || session.principal !== pair.pub || session.key !== pair.pub)
      throw Error("Owner changed");
  }
  async function verify() {
    current();
    if (await context.verify() !== pair.pub) throw Error("Roster changed");
    current();
  }
  async function send(path: string, body: object, method = "POST") {
    current();
    const response = await context.send(base.origin + path, {
      method, signal, credentials: "omit", redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error("Owner request refused (HTTP " + response.status + ")");
    const data = await response.json();
    current();
    return data;
  }
  async function request(operation: string, body: object, method = "POST") {
    const data = await send("/api/v1/hypermesh/squad/" + operation, body, method);
    if (data.version !== 1) throw Error("Invalid owner response");
    return data;
  }
  async function journalAccess() {
    const journal = context.journal;
    if (!journal || !/^squad_[a-f0-9]{64}_[a-f0-9]{32}$/.test(journal.scope)) throw Error("No Squad journal");
    await verify();
    return { audience: journal.audience, post: (operation: string, body: object) =>
      send("/api/v1/acl/sociacl/delegations/" + journal.scope + "/" + operation, body) };
  }
  return {
    async delegate(agent: string, action: "approve" | "revoke") {
      const { audience, post } = await journalAccess();
      await updateDelegation(pair, forum, audience, agent, action, post);
    },
    async task(input: LocalTask, prior?: { action: "pause" | "resume"; delegation: string }) {
      const tenant = signingTenant();
      if (![input.bot, input.assignment, input.device, input.session, input.operation, input.source].every(uuid))
        throw Error("Invalid assignment");
      const { audience, post } = await journalAccess();
      const { active } = await activeDelegations(pair, forum, audience, input.agent, post);
      if (active.length !== 1 || (prior && prior.delegation !== active[0].id))
        throw Error("Current delegation required");
      const delegation = active[0].id;
      const { id, body } = await localIntent(tenant, forum, input, delegation, prior?.action);
      const result = await send("/api/v1/hypermesh/bots/" + input.bot + "/forum/" +
        (prior ? "control" : "tasks"), body);
      if (result.version !== 1 || result.task_id !== id || result.bot_id !== input.bot ||
          result.tenant_id !== tenant || result.assignment_id !== input.assignment ||
          result.session_id !== input.session || result.forum?.id !== forum ||
          result.forum.source_task_id !== input.source || result.forum.principal !== input.agent ||
          result.forum.kind !== "local" || !["paused", "running", "stopped"].includes(result.desired))
        throw Error("Unconfirmed task");
      return { delegation, id, desired: String(result.desired) };
    },
    async link() {
      const tenant = signingTenant();
      const { challenge, expires_at } = await request("account-link/challenge", {});
      await verify();
      const c = decodeJwt(challenge);
      const now = Math.floor(Date.now() / 1000);
      if (c.aud !== domain || c.purpose !== "squad-account-link" || c.tenant_id !== tenant ||
          c.owner_sub !== subject || !uuid(c.owner_id) || !uuid(c.jti) ||
          typeof c.nonce !== "string" || !/^[a-f0-9]{64}$/.test(c.nonce) ||
          !c.iss || !c.iss.startsWith("https://") || new URL(c.iss).origin !== c.iss ||
          !c.exp || !Number.isSafeInteger(c.exp) || c.exp !== expires_at || c.exp <= now || c.exp > now + 300)
        throw Error("Invalid owner challenge");
      const signature = sign(pair, [domain, c.iss, domain, c.jti, c.nonce, String(c.exp),
        tenant, subject, c.owner_id, pair.pub]);
      const result = await request("account-link/submit", { version: 1, challenge, sea_pubkey: pair.pub, signature });
      if (!uuid(result.link_id)) throw Error("Missing account link ID");
    },
    async bind(bot: string, agent: string) {
      const tenant = signingTenant();
      if (!uuid(bot) || !isSeaPubkey(agent) || agent === pair.pub) throw Error("Invalid bot or agent");
      await verify();
      const issued = Math.floor(Date.now() / 1000);
      const sig = sign(pair, ["squad-plane-bot-binding-v1", tenant, forum, bot, pair.pub, agent, String(issued)]);
      const result = await request("bot-bindings", { version: 1, forum_id: forum, bot_id: bot,
        owner_sea_pubkey: pair.pub, agent_pubkey: agent, issued_at: issued, sig }, "PUT");
      if (!uuid(result.binding_id)) throw Error("Missing bot binding ID");
    },
  };
}
