import { isSeaPubkey } from "./identity/forum-check";
import { lookupConfiguredPrincipals } from "./identity/resolve-session-principal";

const ownerSettings = ["MASTODON_OUTBOUND_OWNER", "NOSTR_OUTBOUND_OWNER"] as const;

/** Exposes setting names only. Provider credentials are checked on the outbound request. */
export async function outboundOwnerStartup(
  env: Readonly<Record<string, string | undefined>>,
  lookup = lookupConfiguredPrincipals,
  at = Math.floor(Date.now() / 1000),
) {
  const configured = ownerSettings.flatMap(name => env[name] ? [{ name, value: env[name]! }] : []);
  if (!configured.length) return null;
  const validKeys = configured.filter(({ value }) => isSeaPubkey(value));
  if (!validKeys.length) return { invalid: configured.map(({ name }) => name), authorityUnavailable: false };
  const known = await lookup([...new Set(validKeys.map(({ value }) => value))], at).catch(() => null);
  const invalid = configured.filter(({ value }) => !isSeaPubkey(value) || (known && !known.has(value)));
  return { invalid: invalid.map(({ name }) => name), authorityUnavailable: known === null };
}
