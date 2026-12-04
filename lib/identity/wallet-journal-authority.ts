import { createHmac, timingSafeEqual } from "node:crypto";
import { isSeaPubkey } from "./forum-check";
import { matchesRequestOrigin } from "../request-origin";
import { isFreshDeviceRunActor } from "./site-test-sea-signup";
import type { RunAdmission, TerminalRunAuthority } from "./terminal-run";

const origin = new URL("https://test.s3r.ch");
const tokenShape = /^[A-Za-z0-9_-]{1,4096}\.[a-f0-9]{64}$/;
const generation = /^[a-f0-9]{64}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const run = /^[0-9]{1,20}-[0-9]{1,20}-s3rch-device-transfer$/;
const fields = "audience context expiresAt generation issuedAt method purpose request run target tenant version";
const walletKinds = new Set(["wallet-session", "wallet-confirmation"]);

function claims(token: string, audience: string) {
  if (!tokenShape.test(token)) throw Error("Journal proof refused");
  const [payload] = token.split(".");
  const bytes = Buffer.from(payload, "base64url");
  if (bytes.toString("base64url") !== payload) throw Error("Journal proof refused");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const value = JSON.parse(text);
  if (!value || Object.keys(value).sort((left, right) => left.localeCompare(right)).join(" ") !== fields || value.version !== 1 ||
      value.audience !== audience || value.purpose !== "wallet-device-run" ||
      ![value.issuedAt, value.expiresAt].every(Number.isSafeInteger) ||
      value.expiresAt - value.issuedAt !== 15 ||
      ![value.context, value.request, value.tenant].every(item => typeof item === "string" && uuid.test(item)) ||
      typeof value.generation !== "string" || !generation.test(value.generation) ||
      typeof value.run !== "string" || !run.test(value.run) ||
      typeof value.target !== "string" || typeof value.method !== "string") throw Error("Journal proof refused");
  // Strict canonical encoding also rejects duplicate fields.
  if (JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))) !== text) {
    throw Error("Journal proof refused");
  }
  return value;
}

export function createWalletJournalAuthority(
  request: Request, config: { controllerKey: string; tenant: string },
  env: Record<string, string | undefined>, fetcher: typeof fetch = fetch,
): TerminalRunAuthority {
  if (!/^[a-f0-9]{64}$/.test(config.controllerKey) || !uuid.test(config.tenant) ||
      env.S3RCH_STATEMENT_SOURCE_ORIGIN !== "https://api.test.hyperme.sh" ||
      !matchesRequestOrigin(request, origin)) throw Error("Journal proof refused");
  const siteToken = request.headers.get("x-infra-wallet-run") ?? "";
  const aclToken = request.headers.get("x-infra-wallet-acl") ?? "";
  const site = claims(siteToken, "s3rch"), acl = claims(aclToken, "acl");
  const [encoded, supplied] = siteToken.split(".");
  const expected = createHmac("sha256", Buffer.from(config.controllerKey, "hex"))
    .update("wallet-device-run-v1." + encoded).digest();
  if (!timingSafeEqual(expected, Buffer.from(supplied, "hex"))) throw Error("Journal proof refused");
  const target = new URL(request.url);
  if (site.target !== origin.origin + target.pathname + target.search || site.method !== request.method ||
      site.tenant !== config.tenant ||
      JSON.stringify(site) !== JSON.stringify({ ...acl, audience: "s3rch" })) throw Error("Journal proof refused");
  const admission = Object.freeze({ binding: { run: site.run, generation: site.generation }, operation: site.request });
  function live(value: RunAdmission) {
    const now = Math.floor(Date.now() / 1000);
    return value.operation === admission.operation && value.binding.run === admission.binding.run &&
      value.binding.generation === admission.binding.generation && site.issuedAt <= now && now < site.expiresAt;
  }
  return {
    async admit() {
      if (!live(admission)) throw Error("Journal proof expired");
      return admission;
    },
    async active(value) { return live(value); },
    async complete(value) {
      if (!live(value)) throw Error("Journal proof expired");
    },
    async authorizeToken(value, token) {
      if (!live(value)) return false;
      if (token.kind === "wallet-nonce") return token.subject === null;
      if (walletKinds.has(token.kind)) return token.subject !== null && /^0x[0-9a-fA-F]{40}$/.test(token.subject);
      if (!/^s3rch-identity-(challenge|session)-v1(?::[a-f0-9]{64})?$/.test(token.kind) ||
          !token.subject || !isSeaPubkey(token.subject)) return false;
      return await isFreshDeviceRunActor(token.subject, env, fetcher);
    },
  };
}
