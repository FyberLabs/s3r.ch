import assert from "node:assert/strict";
import test from "node:test";
import { matchesBrowserOrigin, matchesRequestOrigin, requestHost, requestIsSecure } from "./request-origin";

test("TLS termination requires the canonical Host and browser Origin", () => {
  const origin = new URL("https://test.s3r.ch");
  const headers = { host: origin.host, origin: origin.origin, "x-forwarded-proto": "https" };
  const matches = (values: Record<string, string>) =>
    matchesBrowserOrigin(new Request("http://localhost:3000/api/squad", { headers: values }), origin);
  assert.ok(matches(headers));
  assert.ok(!matches({ ...headers, "x-forwarded-host": "other.example" }));
  assert.ok(!matches({ ...headers, "x-forwarded-proto": "https,http" }));
  assert.ok(!matches({ ...headers, host: "other.example", "x-forwarded-host": origin.host }));
  assert.ok(!matches({ ...headers, origin: "https://other.example" }));
  assert.ok(!matches({ ...headers, "x-forwarded-proto": "http" }));
  assert.ok(!matches({ origin: origin.origin, "x-forwarded-host": origin.host, "x-forwarded-proto": "https" }));
});

test("TEST accepts the Worker’s public origin only with its authenticated Container App forwarding", t => {
  const previous = process.env.S3RCH_TEST_ORIGIN_ID;
  const credential = "11111111-1111-5111-8111-111111111111";
  process.env.S3RCH_TEST_ORIGIN_ID = credential;
  t.after(() => {
    if (previous === undefined) delete process.env.S3RCH_TEST_ORIGIN_ID;
    else process.env.S3RCH_TEST_ORIGIN_ID = previous;
  });
  const origin = new URL("https://test.s3r.ch");
  const host = "web.test-environment.azurecontainerapps.io";
  const headers = {
    host, "x-forwarded-host": origin.host, "x-forwarded-proto": "https", "x-azure-fdid": credential,
  };
  const request = (changes: Record<string, string> = {}) =>
    new Request(`https://${host}/api/identity/sea-signup`, { method: "PATCH", headers: { ...headers, ...changes } });

  assert.ok(matchesRequestOrigin(request(), origin));
  assert.ok(matchesBrowserOrigin(request({ origin: origin.origin }), origin));
  assert.ok(!matchesBrowserOrigin(request(), origin));
  assert.ok(!matchesBrowserOrigin(request({ origin: "https://other.example" }), origin));
  assert.ok(!matchesRequestOrigin(request({ "x-azure-fdid": "" }), origin));
  assert.ok(!matchesRequestOrigin(request({ "x-azure-fdid": "22222222-2222-5222-8222-222222222222" }), origin));
  assert.ok(!matchesRequestOrigin(request({ "x-forwarded-host": "test.s3r.ch, other.example" }), origin));
  assert.ok(!matchesRequestOrigin(request({ "x-forwarded-host": "other.example" }), origin));
  assert.ok(!matchesRequestOrigin(request({ "x-forwarded-proto": "https,http" }), origin));
  assert.ok(!matchesRequestOrigin(request({ "x-forwarded-proto": "http" }), origin));
  assert.ok(!matchesRequestOrigin(request({ "x-forwarded-host": "s3r.ch" }), new URL("https://s3r.ch")));
  delete process.env.S3RCH_TEST_ORIGIN_ID;
  assert.ok(!matchesRequestOrigin(request(), origin));
});


test("normalized forwarding metadata owns public host and cookie scheme", () => {
  const request = new Request("http://internal:8080/api/identity/nonce", {
    headers: { host: "s3r.ch", "x-forwarded-host": "test.s3r.ch", "x-forwarded-proto": "https" },
  });
  assert.equal(requestHost(request), "test.s3r.ch");
  assert.equal(requestIsSecure(request), true);
  // The helper is not the edge authenticator: poisoned metadata must be replaced
  // before it reaches this boundary. Keep that deployment dependency explicit.
  const poisoned = new Request(request, { headers: {
    host: "s3r.ch", "x-forwarded-host": "attacker.invalid", "x-forwarded-proto": "http",
  } });
  assert.equal(requestHost(poisoned), "attacker.invalid");
  assert.equal(requestIsSecure(poisoned), false);
});

test("direct localhost development preserves its port and HTTP scheme", () => {
  for (const hostname of ["localhost", "127.0.0.1"]) {
    const origin = new URL(`http://${hostname}:3000`);
    const request = new Request(`${origin}/api/identity/nonce`, { headers: { origin: origin.origin } });
    assert.equal(requestHost(request), origin.host);
    assert.equal(requestIsSecure(request), false);
    assert.equal(matchesBrowserOrigin(request, origin), true);
    assert.equal(matchesBrowserOrigin(request, new URL("https://s3r.ch")), false);
  }
});
