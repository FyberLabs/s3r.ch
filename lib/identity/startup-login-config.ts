import { serviceSecret } from "../service-secret";
import { hasExactFields } from "./exact-fields";
import { compareStrings } from "../compare-strings";
import { createHash, createPublicKey } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { findOidcProvider, type OidcProvider } from "./providers";
import { snapshotStartupLoginBinding, type StartupLoginBinding } from "./startup-linked-login";

export type StartupLoginConfig = Readonly<{ binding: StartupLoginBinding; provider: OidcProvider; alias: string; endpoint: string }>;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
function fields(value: unknown, names: string[]): value is Record<string, unknown> {
  return hasExactFields(value, names);
}
const quote = (value: unknown): string => JSON.stringify(value).replace(/[\u007f-\uffff]/g,
  character => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort(compareStrings).map(key => `${quote(key)}:${canonical(value[key])}`).join(",")}}`;
  return quote(value);
}
export const TEST_GITHUB_MEMBER_ENDPOINT = "https://api.test.hyperme.sh/auth/startup/identity/github-member";
export const TEST_NIGHTLY_MEMBER_ENDPOINT = "https://api.test.hyperme.sh/auth/startup/identity/synthetic-member";
const NIGHTLY_AUDIENCE = "s3rch-startup-nightly";
const NIGHTLY_BROKER = "startup-nightly";
const TEST_ISSUER = "https://auth.test.hyperme.sh/realms/controlplane";
const digest = (value: unknown) => createHash("sha256").update(canonical(value) + "\n").digest("hex");
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value) && value !== "00000000-0000-0000-0000-000000000000";

/** Consume canonical bytes produced by the shared Python validator. Requiring
 * exact canonical JSON also rejects duplicate keys and ambiguous encodings.
 */
export function parseStartupLoginConfig(raw: Uint8Array, env: Record<string, string | undefined>,
  nightly = false): StartupLoginConfig {
  const refuse = () => { throw Error("Startup identity configuration unavailable"); };
  if (raw.byteLength < 1 || raw.byteLength > 16384) return refuse();
  let value: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    value = JSON.parse(text);
    if (canonical(value) + "\n" !== text) return refuse();
  } catch { return refuse(); }
  if (object(value) && "broker" in value) return parseTestMember(value, raw, env, nightly);
  if (nightly) return refuse();
  if (!fields(value, ["schema_version", "binding", "binding_sha256", "owner"]) || value.schema_version !== 1 ||
      !fields(value.binding, ["version", "entra", "sea_public_key", "organizations", "platform_admin", "keycloak_admin"]) || value.binding.version !== 1 ||
      !fields(value.owner, ["tenant_id", "network_id", "profile", "broker"]) ||
      !fields(value.owner.profile, ["email"]) || typeof value.owner.profile.email !== "string" ||
      value.owner.profile.email.length > 254 || !/^[^\s@\x00-\x1f\x7f]{1,64}@[^\s@\x00-\x1f\x7f]{1,253}$/.test(value.owner.profile.email) ||
      !fields(value.owner.broker, ["issuer", "audience"]) ||
      !fields(value.binding.entra, ["tenant_id", "object_id", "issuer", "audience", "subject", "broker"]) ||
      !uuid(value.binding.entra.tenant_id) || !uuid(value.binding.entra.object_id) || !uuid(value.binding.entra.audience) ||
      value.binding.entra.issuer !== `https://login.microsoftonline.com/${value.binding.entra.tenant_id}/v2.0` ||
      typeof value.binding.entra.subject !== "string" || !/^[\x21-\x7e]{1,256}$/.test(value.binding.entra.subject) ||
      typeof value.binding.entra.broker !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(value.binding.entra.broker) ||
      !fields(value.binding.platform_admin, ["spanopticon", "hyperme.sh"]) ||
      Object.values(value.binding.platform_admin).some(flag => typeof flag !== "boolean") ||
      !fields(value.binding.keycloak_admin, ["realm", "enabled"]) || typeof value.binding.keycloak_admin.enabled !== "boolean" ||
      typeof value.binding.keycloak_admin.realm !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(value.binding.keycloak_admin.realm) ||
      !fields(value.binding.organizations, ["fyberlabs", "hyperme.sh", "tennesseewindage"]) ||
      value.binding_sha256 !== digest(value.binding)) return refuse();
  const organizations = [];
  for (const slug of Object.keys(value.binding.organizations).sort(compareStrings)) {
    const row = value.binding.organizations[slug];
    if (!fields(row, ["tenant_id", "organization_id", "roles"])) return refuse();
    organizations.push({ slug, id: row.organization_id, tenant_id: row.tenant_id, roles: row.roles });
  }
  const binding = snapshotStartupLoginBinding({ ...value.binding, binding_sha256: value.binding_sha256,
    mapping_sha256: digest(value), tenant_id: value.owner.tenant_id, network_id: value.owner.network_id, organizations });
  if (!binding || !validSeaPoint(binding.sea_public_key)) return refuse();
  const provider = findOidcProvider(env, env.S3RCH_STARTUP_LOGIN_PROVIDER);
  if (!binding || !provider || provider.issuer !== value.owner.broker.issuer || provider.clientId !== value.owner.broker.audience ||
      !provider.issuer.startsWith("https://")) return refuse();
  let endpoint: URL;
  try { endpoint = new URL(env.S3RCH_STARTUP_AUTH_URL ?? ""); } catch { return refuse(); }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !endpoint.pathname.endsWith("/auth/startup/identity")) return refuse();
  return Object.freeze({ binding, provider, alias: value.binding.entra.broker, endpoint: endpoint.href });
}

function validSeaPoint(seaPublicKey: string): boolean {
  try {
    if (!/^[A-Za-z0-9_-]{64}\.[A-Za-z0-9_-]{64}$/.test(seaPublicKey)) return false;
    const [x, y] = seaPublicKey.split(".");
    createPublicKey({ key: { kty: "EC", crv: "P-384", x, y }, format: "jwk" });
    return true;
  } catch { return false; }
}

function parseTestMember(value: Record<string, unknown>, raw: Uint8Array,
  env: Record<string, string | undefined>, nightly: boolean): StartupLoginConfig {
  const refuse = () => { throw Error("Startup identity configuration unavailable"); };
  const alias = nightly ? NIGHTLY_BROKER : "github";
  const endpoint = nightly ? TEST_NIGHTLY_MEMBER_ENDPOINT : TEST_GITHUB_MEMBER_ENDPOINT;
  const audience = nightly ? NIGHTLY_AUDIENCE : "s3rch-web";
  if (!fields(value, ["version", "environment", "tenant_id", "network_id", "broker", "sea_public_key"]) ||
      value.version !== 1 || value.environment !== "test" || value.network_id !== "hyperme.sh" ||
      !fields(value.broker, ["issuer", "audience", "subject", "provider"]) ||
      value.broker.provider !== alias || value.broker.issuer !== TEST_ISSUER || value.broker.audience !== audience ||
      (!nightly && env.S3RCH_STARTUP_AUTH_URL !== endpoint)) return refuse();
  const fingerprint = createHash("sha256").update(raw).digest("hex");
  const binding = snapshotStartupLoginBinding({ binding_sha256: fingerprint, mapping_sha256: fingerprint,
    sea_public_key: value.sea_public_key, tenant_id: value.tenant_id, network_id: value.network_id,
    ...(nightly ? { oidc: { provider: NIGHTLY_BROKER, subject: value.broker.subject } }
      : { github: { subject: value.broker.subject } }), organizations: [] });
  const provider = nightly ? {
    kind: "oidc" as const, id: NIGHTLY_BROKER, label: "TEST startup identity",
    issuer: TEST_ISSUER, clientId: audience, walletLookupUrl: null,
    authorizationEndpoint: TEST_ISSUER + "/protocol/openid-connect/auth",
    tokenEndpoint: TEST_ISSUER + "/protocol/openid-connect/token",
    jwksUri: TEST_ISSUER + "/protocol/openid-connect/certs",
  } : findOidcProvider(env, env.S3RCH_STARTUP_LOGIN_PROVIDER);
  if (!binding || !validSeaPoint(binding.sea_public_key) || !provider ||
      provider.issuer !== TEST_ISSUER || provider.clientId !== value.broker.audience) return refuse();
  return Object.freeze({ binding, provider, alias, endpoint });
}

/** Default off. No file read or network call occurs until explicitly enabled. */
export async function readStartupLoginConfig(env: Record<string, string | undefined> = process.env,
  nightly = false): Promise<StartupLoginConfig | null> {
  if (env.S3RCH_STARTUP_LOGIN_ENABLED !== "1") return null;
  if (nightly) {
    const input = env.S3RCH_STARTUP_NIGHTLY_MEMBER_CONFIG;
    if (!input || input.length > 16384) return null;
    const setting = input.endsWith("\n") ? input : input + "\n";
    return parseStartupLoginConfig(new TextEncoder().encode(setting), env, true);
  }
  const githubMember = serviceSecret(env, "S3RCH_STARTUP_GITHUB_MEMBER_CONFIG", true);
  if (githubMember !== undefined) {
    if (env.STARTUP_IDENTITY_CONFIG_FILE || githubMember.length > 16384 ||
        env.S3RCH_STARTUP_AUTH_URL !== TEST_GITHUB_MEMBER_ENDPOINT) throw Error("Startup identity configuration unavailable");
    return parseStartupLoginConfig(new TextEncoder().encode(githubMember), env);
  }
  const path = env.STARTUP_IDENTITY_CONFIG_FILE;
  if (!path || !isAbsolute(path) || !env.S3RCH_STARTUP_LOGIN_PROVIDER) throw Error("Startup identity configuration unavailable");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== process.geteuid?.() || stat.mode & 0o077 || stat.nlink !== 1 || stat.size > 16384) {
      throw Error("Startup identity configuration unavailable");
    }
    const bytes = Buffer.alloc(16385); let used = 0;
    while (used < bytes.byteLength) {
      const { bytesRead } = await file.read(bytes, used, bytes.byteLength - used, null);
      if (bytesRead === 0) break;
      used += bytesRead;
    }
    return parseStartupLoginConfig(bytes.subarray(0, used), env);
  } finally { await file.close(); }
}
