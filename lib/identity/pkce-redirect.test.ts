import assert from "node:assert/strict";
import test from "node:test";
import { pkceRedirect } from "./pkce-redirect";

test("all 39 registered redirects preserve the slash and omit navigation state", () => {
  const paths = ["/", "/contacts", "/contacts/", "/feed", "/feed/", "/feed/squad", "/feed/squad/",
    "/forum", "/forum/", "/identity/devices", "/identity/devices/", "/media", "/media/"];
  for (const host of ["test.s3r.ch", "s3r.ch", "www.s3r.ch"]) {
    for (const path of paths) {
      const expected = "https://" + host + path;
      assert.equal(pkceRedirect(new URL(expected + "?forum=abc&task=one#section")), expected);
    }
  }
});

test("unregistered origins and near misses cannot become PKCE callbacks", () => {
  for (const origin of ["http://s3r.ch", "https://s3r.ch:8443", "https://s3r.ch.example", "https://preview.s3r.ch"]) {
    assert.throws(() => pkceRedirect({ origin, pathname: "/forum" }), /Unregistered/);
  }
  for (const pathname of ["//", "/feed//", "/Forum", "/feed%2Fsquad", "/media/edit", "/api/identity/oauth/callback"]) {
    assert.throws(() => pkceRedirect({ origin: "https://test.s3r.ch", pathname }), /Unregistered/);
  }
});
