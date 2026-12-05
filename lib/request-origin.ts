import { testOriginAllowed } from "./test-origin-guard";

/** Trust boundary: deployed requests must arrive through the authenticated
 * Cloudflare-to-origin path, which overwrites forwarded host/protocol and blocks
 * direct origin access. TEST Worker forwarding also verifies the origin
 * credential before using the canonical metadata.
 * See docs/request-origin-trust.md before adding another ingress path.
 */
export function requestIsSecure(request: Request): boolean {
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() === "https";
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function requestHost(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-host");
  if (forwarded) return forwarded.split(",")[0]?.trim() ?? "";
  return request.headers.get("host") ?? new URL(request.url).host;
}

/** Browser writes also require an explicit canonical Origin. */
export function matchesBrowserOrigin(request: Request, origin: URL): boolean {
  return request.headers.get("origin") === origin.origin && matchesRequestOrigin(request, origin);
}

/** Canonical ingress check for reads that do not carry a browser Origin. */
export function matchesRequestOrigin(request: Request, origin: URL): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const testOriginId = process.env.S3RCH_TEST_ORIGIN_ID;
  // The TEST Worker sends the Container App's Host and replaces the public forwarding headers.
  if (origin.origin === "https://test.s3r.ch" && testOriginId !== undefined &&
      request.headers.get("x-forwarded-host") === origin.host && forwardedProto === "https" &&
      testOriginAllowed(testOriginId, request.headers.get("x-azure-fdid"))) return true;

  if (requestHost(request) !== origin.host) return false;
  const host = request.headers.get("host");
  if (host !== null && host !== origin.host) return false;
  if (forwardedProto !== null && forwardedProto !== origin.protocol.slice(0, -1)) return false;
  if (new URL(request.url).origin === origin.origin) return true;
  return origin.protocol === "https:" && host === origin.host && forwardedProto !== null && requestIsSecure(request);
}
