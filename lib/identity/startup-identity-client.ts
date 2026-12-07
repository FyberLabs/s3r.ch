import { TEST_GITHUB_MEMBER_ENDPOINT, TEST_NIGHTLY_MEMBER_ENDPOINT } from "./startup-login-config";
import { terminalStartupHeaders } from "./terminal-run";
import { IdentityResponseInvalid, readBoundedIdentityJson } from "./bounded-json";
import { resolveStartupLinkedIdentity, snapshotStartupLoginBinding,
  type StartupLinkedIdentity, type StartupLoginBinding } from "./startup-linked-login";

/** Server-side read adapter for Auth's configured endpoint. The caller owns the
 * verified OIDC exchange; bearer tokens exist only for this request, never storage.
 */
export function createStartupIdentityClient(input: {
  endpoint: string; expected: StartupLoginBinding; fetch?: typeof fetch;
  onRefusal?: (reason: "identity-http-refused" | "identity-response-invalid" |
    "identity-binding-mismatch" | "identity-transport") => void;
}) {
  const endpoint = new URL(input.endpoint), expected = snapshotStartupLoginBinding(input.expected);
  const directEndpoint = expected?.github ? TEST_GITHUB_MEMBER_ENDPOINT
    : expected?.oidc ? TEST_NIGHTLY_MEMBER_ENDPOINT : null;
  if (!expected || endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || (directEndpoint ? endpoint.href !== directEndpoint
        : !endpoint.pathname.endsWith("/auth/startup/identity"))) {
    throw Error("Explicit startup identity configuration required");
  }
  const target = endpoint.href, fetcher = input.fetch ?? fetch;
  return Object.freeze({
    async resolve(accessToken: string, verifiedSubject: string,
      existing: Readonly<{ sea_public_key: string; person_id?: string }>, abort?: AbortSignal): Promise<StartupLinkedIdentity | null> {
      if (typeof accessToken !== "string" || !/^[\x21-\x7e]{1,16384}$/.test(accessToken)) return null;
      // Capture the existing account before any network operation.
      const account = { sea_public_key: existing.sea_public_key, person_id: existing.person_id };
      const signal = AbortSignal.any([AbortSignal.timeout(5000), ...(abort ? [abort] : [])]);
      try {
        signal.throwIfAborted();
        const response = await fetcher(target, { method: "GET", redirect: "error", cache: "no-store",
          credentials: "omit", signal, headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", ...await terminalStartupHeaders(target) } });
        if (response.status !== 200) {
          input.onRefusal?.("identity-http-refused");
          await response.body?.cancel().catch(() => {});
          return null;
        }
        if (signal.aborted || response.redirected || !response.body ||
            response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
          input.onRefusal?.(signal.aborted ? "identity-transport" : "identity-response-invalid");
          await response.body?.cancel().catch(() => {});
          return null;
        }
        const value = await readBoundedIdentityJson(response, 16384, signal);
        const result = resolveStartupLinkedIdentity(value, expected, verifiedSubject, account);
        if (!result) input.onRefusal?.("identity-binding-mismatch");
        return result;
      } catch (error) {
        input.onRefusal?.(error instanceof IdentityResponseInvalid ? "identity-response-invalid" : "identity-transport");
        return null;
      }
    },
  });
}
