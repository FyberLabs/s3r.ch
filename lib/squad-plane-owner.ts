import { base64url, decodeJwt } from "jose";
import { lengthPrefixed, parsePrincipalId, signWithKeyring } from "sociacl-ids";
import { accessToken, currentSession } from "./identity/browser-login";
import { isSeaPubkey } from "./identity/forum-check";
import type { SeaPair } from "./identity/sea";
import { updateDelegation } from "./squad-static-delegation";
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
  journal?: { scope: string; audience: string };
  session: () => { token: string; principal: string; key: string };
  verify: () => Promise<string>;
  send: typeof fetch;
};

export function ownerContext(squad: Parameters<typeof readSquadOwner>[0]): Context {
  return {
    journal: { scope: squad.scope, audience: location.origin },
    origin: process.env.NEXT_PUBLIC_SEA_AUTH_ORIGIN ?? "",
    session() {
      const session = currentSession();
      if (!session) throw Error("Sign in required");
      return { token: accessToken(), principal: session.principal, key: session.currentKey };
    },
    verify: () => readSquadOwner(squad),
    send: fetch,
  };
}

export function planeOwner(pair: SeaPair, forum: string, context: Context, signal: AbortSignal) {
  const base = new URL(context.origin);
  if (base.protocol !== "https:" || base.href !== base.origin + "/" ||
      base.origin === globalThis.location?.origin) throw Error("Invalid Plane origin");
  const { token } = context.session();
  // These fields bind the request. Plane authenticates the token and the signed challenge.
  const claims = decodeJwt(token);
  const subject = claims.sub;
  const tenant = claims["https://spanopticon.dev/tenant_id"] ?? claims.tenant_id;
  if (!uuid(tenant) || !subject) throw Error("Owner tenant session required");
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
      headers: { Authorization: "Bearer " + token, "X-Tenant-ID": String(tenant), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error("Owner request refused");
    const data = await response.json();
    current();
    return data;
  }
  async function request(operation: string, body: object, method = "POST") {
    const data = await send("/api/v1/hypermesh/squad/" + operation, body, method);
    if (data.version !== 1) throw Error("Invalid owner response");
    return data;
  }
  return {
    async delegate(agent: string, action: "approve" | "revoke") {
      const journal = context.journal;
      if (!journal || !/^squad_[a-f0-9]{64}_[a-f0-9]{32}$/.test(journal.scope)) throw Error("No Squad journal");
      await verify();
      await updateDelegation(pair, forum, journal.audience, agent, action, (operation, body) =>
        send("/api/v1/acl/sociacl/delegations/" + journal.scope + "/" + operation, body));
    },
    async link() {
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
      if (!uuid(result.link_id)) throw Error("Missing link receipt");
    },
    async bind(bot: string, agent: string) {
      if (!uuid(bot) || !isSeaPubkey(agent) || agent === pair.pub) throw Error("Invalid bot or agent");
      await verify();
      const issued = Math.floor(Date.now() / 1000);
      const sig = sign(pair, ["squad-plane-bot-binding-v1", tenant, forum, bot, pair.pub, agent, String(issued)]);
      const result = await request("bot-bindings", { version: 1, forum_id: forum, bot_id: bot,
        owner_sea_pubkey: pair.pub, agent_pubkey: agent, issued_at: issued, sig }, "PUT");
      if (!uuid(result.binding_id)) throw Error("Missing binding receipt");
    },
  };
}
