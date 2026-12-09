import assert from "node:assert/strict";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { authenticateSquadSchedule, SQUAD_SCHEDULE_AUDIENCE } from "./test-squad-scheduled-run";

test("the TEST Squad controller accepts only the configured ES384 signer", async t => {
  const name = "S3RCH_TEST_SQUAD_SCHEDULER_JWK";
  const original = process.env[name];
  t.after(() => {
    if (original === undefined) delete process.env[name];
    else process.env[name] = original;
  });

  const kid = "scheduler-key-version";
  const trusted = await generateKeyPair("ES384");
  const other = await generateKeyPair("ES384");
  const legacy = await generateKeyPair("ES256");
  process.env[name] = JSON.stringify({ ...await exportJWK(trusted.publicKey), kid });
  const claims = {
    repository: "FyberLabs/infra",
    repository_id: "1170063982",
    ref: "refs/heads/main",
    event_name: "schedule",
    run_attempt: "1",
    run_id: "123",
    workflow_ref: "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main",
    job_workflow_ref: "FyberLabs/infra/.github/workflows/nightly-batch.yml@refs/heads/main",
  };
  async function authenticate(key: CryptoKey, alg = "ES384", keyId = kid, runAttempt = "1") {
    const token = await new SignJWT({ ...claims, run_attempt: runAttempt })
      .setProtectedHeader({ alg, kid: keyId, typ: "JWT" })
      .setIssuer("urn:fyberlabs:infra:test:squad-scheduler")
      .setAudience(SQUAD_SCHEDULE_AUDIENCE)
      .setSubject("repo:FyberLabs/infra:ref:refs/heads/main")
      .setIssuedAt()
      .setExpirationTime("2 minutes")
      .sign(key);
    return authenticateSquadSchedule(new Request("https://test.s3r.ch/api/identity/sea-signup", {
      headers: { Authorization: "Bearer " + token },
    }));
  }
  assert.equal(await authenticate(trusted.privateKey), "123");
  assert.equal(await authenticate(other.privateKey), null);
  assert.equal(await authenticate(legacy.privateKey, "ES256"), null);
  assert.equal(await authenticate(trusted.privateKey, "ES384", "old-version"), null);
  assert.equal(await authenticate(trusted.privateKey, "ES384", kid, "2"), null);
  delete process.env[name];
  assert.equal(await authenticate(trusted.privateKey), null);
});
