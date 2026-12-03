import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createWalletJournalAuthority } from "./wallet-journal-authority";

const origin = "https://test.s3r.ch";
const key = "1".repeat(64);
const tenant = "11111111-1111-1111-1111-111111111111";
const config = {
  controllerKey: key,
  scopes: { "s3rch-device-transfer": { tenant } },
} as Parameters<typeof createWalletJournalAuthority>[1];

function signed(claims: Record<string, unknown>, secret: string) {
  const ordered = Object.fromEntries(Object.entries(claims).sort(([a], [b]) => a.localeCompare(b)));
  const payload = Buffer.from(JSON.stringify(ordered)).toString("base64url");
  return payload + "." + createHmac("sha256", Buffer.from(secret, "hex"))
    .update("wallet-device-run-v1." + payload).digest("hex");
}

test("Infra proof is required for the exact browser request and suite", async () => {
  const now = Math.floor(Date.now() / 1000);
  const target = origin + "/api/identity/nonce";
  const proof = {
    version: 1, purpose: "wallet-device-run", audience: "s3rch",
    run: "100-1-s3rch-device-transfer", generation: "a".repeat(64), tenant,
    context: "22222222-2222-2222-2222-222222222222", request: "33333333-3333-3333-3333-333333333333",
    target, method: "GET", issuedAt: now, expiresAt: now + 15,
  };
  const env = { S3RCH_DEVICE_WALLET_CONFIG: "configured" };
  const headers = {
    "x-infra-wallet-run": signed(proof, key),
    "x-infra-wallet-acl": signed({ ...proof, audience: "acl" }, "2".repeat(64)),
  };
  const request = new Request(target, { headers });
  const owner = createWalletJournalAuthority(request, config, env);
  const active = (await owner.admit(request))!;
  assert.equal(await owner.authorizeToken(active, { kind: "wallet-nonce", subject: null }), true);
  assert.equal(await owner.authorizeToken(active, { kind: "provider-id-token", subject: tenant }), false);
  assert.throws(() => createWalletJournalAuthority(new Request(target, { method: "POST", headers }), config, env));
  assert.throws(() => createWalletJournalAuthority(new Request(target, {
    headers: { ...headers, "x-infra-wallet-run": signed(proof, "3".repeat(64)) },
  }), config, env));
  assert.throws(() => createWalletJournalAuthority(new Request(target, {
    headers: { ...headers, "x-infra-wallet-acl": signed({ ...proof, audience: "acl", target: origin + "/contacts" }, "2".repeat(64)) },
  }), config, env));
});
