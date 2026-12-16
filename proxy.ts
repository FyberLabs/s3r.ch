import { serviceSecret } from "./lib/service-secret";
import { channel } from "node:diagnostics_channel";
import { NextResponse, type NextRequest } from "next/server";
import { terminalRuntimeConfig } from "./lib/identity/terminal-runtime-config";
import { terminalRouteKind, terminalGrantPresent } from "./lib/identity/terminal-route-policy";
import { matchesRequestOrigin } from "./lib/request-origin";
import { testOriginAllowed, testWorkerOriginHeaders } from "./lib/test-origin-guard";
/** Proxy rejects untrusted ingress and normalizes its authenticated routing metadata. */
export function proxy(request: NextRequest) {
  const testOriginId = serviceSecret(process.env, "S3RCH_TEST_ORIGIN_ID");
  if (!testOriginAllowed(testOriginId, request.headers.get("x-azure-fdid"), {
    method: request.method, pathname: request.nextUrl.pathname,
  })) return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  try {
    const headers = testWorkerOriginHeaders(request.headers, testOriginId);
    const next = headers ? NextResponse.next({ request: { headers } }) : NextResponse.next();
    const { config } = terminalRuntimeConfig();
    if (!config) return next;
    const cookies = request.headers.get("cookie") ?? "";
    // Container liveness is read-only and must remain available on localhost.
    if (request.method === "GET" && new URL(request.url).pathname === "/api/health" && !cookies) return next;
    if (cookies.length > 16384) throw Error("Terminal cookie bound");
    const originRequest = headers ? new Request(request.url, { headers }) : request;
    if (!matchesRequestOrigin(originRequest, new URL(config.origin))) throw Error("Terminal origin unavailable");
    const kind = terminalRouteKind(request), grant = terminalGrantPresent(request);
    if (request.headers.has("x-infra-wallet-run") && request.headers.has("x-infra-wallet-acl") &&
        process.env.S3RCH_DEVICE_WALLET_CONFIG &&
        (kind === "wallet-enrollment" || kind === "device" || kind === "contacts")) return next;
    if (kind === "unsupported" || kind === "api" && grant ||
        kind === "wallet-enrollment" && (!grant || !process.env.S3RCH_DEVICE_WALLET_CONFIG) ||
        ["experiment", "device", "startup"].includes(kind) && !grant) throw Error("Terminal route unavailable");
    return next;
  } catch (error) {
    channel("s3rch.terminal.rejection").publish({ error });
    return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
