import assert from "node:assert/strict";
import test from "node:test";
import { changes, findings } from "./check-static-client.mjs";

test("a new API route fails even when an old one disappears", () => {
  const path = "app/api/example/route.ts";
  const actual = findings(path, "").map(hit => path + " " + hit);
  assert.deepEqual(changes(actual, ["app/api/old/route.ts route"]), [
    "Unexpected server dependency or route: app/api/example/route.ts route",
    "Remove obsolete entry: app/api/old/route.ts route",
  ]);
  assert.deepEqual(findings("src/app/profile/route.js", ""), ["route"]);
});

test("count each dependency and client credential independently", () => {
  assert.deepEqual(findings("package.json", '{"dependencies":{"pg":"1"}}'), ["module pg"]);
  const hits = findings("components/Card.tsx", `
    import Link from "${"next/link"}";
    import("${"undici"}");
    require("${"@azure/identity"}");
    process.env["EXAMPLE_API_KEY"];
    serviceSecret(env, "S3RCH_SESSION_SIGNING_KEY");
    env.S3RCH_SERVICE_CREDENTIAL_FILE;
    serviceSecret(env, "S3RCH_SERVICE_CREDENTIAL");
    serviceSecret(env, "S3RCH_MEDIA_SIGNING_KEY");
    import.meta.env.VITE_CLIENT_SECRET;
    const { S3RCH_SESSION_SIGNING_KEY_FILE } = process.env;
  `);
  assert.equal(hits.length, 10);
  assert.deepEqual(changes(hits, hits), []);
  assert.equal(changes([...hits, hits[0]], hits).length, 1);
  assert.deepEqual(findings("lib/public.ts", "import.meta.env.VITE_TENANT_ID"), []);
});

test("inventory named and computed service keys at every use", () => {
  const source = `const ENV_API_KEY = "SPANOPTICON_API_KEY";
    serviceSecret(env, ENV_API_KEY);
    env[ENV_API_KEY];
    serviceSecret(env, key);
    serviceSecret(env, "CUSTOM_CREDENTIAL");`;
  assert.deepEqual(findings("lib/client.ts", source), [
    "setting SPANOPTICON_API_KEY", "service credential", "setting CUSTOM_CREDENTIAL", "setting SPANOPTICON_API_KEY",
  ]);
});

test("cover signing keys, ACL credentials, outbound passwords, tokens and computed settings", () => {
  const hits = findings("lib/client.ts", `process.env${"."}S3RCH_ROOM_WEBHOOK_SIGNING_KEY;
    env${"."}S3RCH_DEVICE_WALLET_ACL_KEY; env${"."}S3RCH_SQUAD_ROSTER_CREDENTIAL;
    env${"."}ATPROTO_APP_PASSWORD; env${"."}MASTODON_ACCESS_TOKEN; env[name];`);
  assert.equal(hits.length, 6);
  assert.ok(hits.includes("computed setting"));
});

test("retired identity and seed endpoints cannot return to client code", () => {
  for (const path of ["/api/identity/sea", "/api/identity/oauth/callback", "/api/seed"]) {
    assert.deepEqual(findings("lib/login.ts", 'fetch("' + path + '")'), ["retired site endpoint"]);
  }
  assert.deepEqual(findings("lib/login.ts", 'fetch("/api/v1/auth/sea")'), []);
});
