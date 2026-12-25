import assert from "node:assert/strict";
import test from "node:test";
import { validAuthorization } from "./test-pkce-browser.mjs";

test("TEST browser requires the same callback path and S256 on the TEST issuer", () => {
  for (const path of ["/forum", "/forum/"]) {
    const url = new URL("https://auth.test.hyperme.sh/realms/controlplane/protocol/openid-connect/auth");
    url.search = new URLSearchParams({
      client_id: "s3rch-web", redirect_uri: "https://test.s3r.ch" + path, response_type: "code",
      code_challenge_method: "S256", code_challenge: "challenge", state: "state", nonce: "nonce",
    });
    assert.ok(validAuthorization(url, path));
    assert.ok(!validAuthorization(url, path === "/forum" ? "/forum/" : "/forum"));
    url.hostname = "auth.hyperme.sh";
    assert.ok(!validAuthorization(url, path));
    url.hostname = "auth.test.hyperme.sh";
    url.searchParams.set("code_challenge_method", "plain");
    assert.ok(!validAuthorization(url, path));
  }
});
