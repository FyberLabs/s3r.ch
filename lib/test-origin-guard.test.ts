import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesBrowserOrigin, matchesRequestOrigin } from "./request-origin";
import { testOriginAllowed, testWorkerOriginHeaders } from "./test-origin-guard";

const expected = "01234567-89ab-5def-8123-456789abcdef";

test("existing origins keep platform ingress policy and opted-in origins require the exact header", () => {
  assert.equal(testOriginAllowed(undefined, undefined), true);
  assert.equal(testOriginAllowed(expected, expected), true);
  for (const header of [undefined, "", expected.toUpperCase(), [expected], expected + "," + expected]) {
    assert.equal(testOriginAllowed(expected, header), false);
  }
  assert.equal(testOriginAllowed("", undefined), false);
});

test("only the read-only HTTP health probe can omit the configured origin header", () => {
  assert.equal(testOriginAllowed(expected, undefined, { method: "GET", pathname: "/version.json" }), true);
  assert.equal(testOriginAllowed(expected, undefined, { method: "POST", pathname: "/version.json" }), false);
  assert.equal(testOriginAllowed(expected, undefined, { method: "GET", pathname: "/api/version" }), false);
  assert.equal(testOriginAllowed("misconfigured", undefined, { method: "GET", pathname: "/version.json" }), false);
  assert.equal(testOriginAllowed(expected, undefined), false);
});

test("authenticated TEST Worker forwarding restores the public Host for the route", () => {
  const origin = new URL("https://test.s3r.ch");
  const host = "web.test-environment.azurecontainerapps.io";
  const url = `https://${host}/api/identity/verify`;
  const headers = {
    host, "x-forwarded-host": origin.host, "x-forwarded-proto": "https", "x-azure-fdid": expected,
  };
  const incoming = new Headers(headers);
  const normalized = testWorkerOriginHeaders(incoming, expected);
  assert.ok(normalized);
  assert.equal(incoming.get("host"), host);
  assert.equal(normalized.get("host"), origin.host);
  assert.ok(matchesRequestOrigin(new Request(url, { headers: normalized }), origin));
  assert.ok(!matchesBrowserOrigin(new Request(url, { headers: normalized }), origin));
  normalized.set("origin", origin.origin);
  assert.ok(matchesBrowserOrigin(new Request(url, { headers: normalized }), origin));

  for (const change of [
    { "x-azure-fdid": "" },
    { "x-azure-fdid": "22222222-2222-5222-8222-222222222222" },
    { "x-forwarded-host": "test.s3r.ch, other.example" },
    { "x-forwarded-host": "s3r.ch" },
    { "x-forwarded-proto": "https,http" },
    { "x-forwarded-proto": "http" },
  ]) {
    assert.equal(testWorkerOriginHeaders(new Headers({ ...headers, ...change }), expected), undefined);
  }
  assert.equal(testWorkerOriginHeaders(incoming, undefined), undefined);
});
