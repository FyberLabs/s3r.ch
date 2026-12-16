import { withSecretFiles } from "../../scripts/secret-file-fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { agentSessionConfig } from "./agent-session-config";

const tenant = "01234567-89ab-cdef-0123-456789abcdef";
const acl = withSecretFiles({
  S3RCH_AUTHORITY_BACKEND: "acl",
  S3RCH_STATEMENT_SOURCE_ORIGIN: "https://acl.example",
  S3RCH_STATEMENT_SOURCE_TENANT_ID: tenant,
  S3RCH_STATEMENT_SOURCE_SCOPE: "s3rch-forum-agent",
  S3RCH_IDENTITY_REPLAY_TENANT_ID: tenant,
  S3RCH_SERVICE_CREDENTIAL: "private-key",
});

test("agent sessions use the existing tenant ACL source and service credential", () => {
  assert.equal(agentSessionConfig({}), undefined);
  const result = agentSessionConfig(acl);
  assert.deepEqual(result?.source, {
    origin: acl.S3RCH_STATEMENT_SOURCE_ORIGIN, tenant, scope: acl.S3RCH_STATEMENT_SOURCE_SCOPE,
    apiKey: acl.S3RCH_SERVICE_CREDENTIAL,
  });
  assert.deepEqual(result?.trust.jwks.keys, []);
});

test("missing scope or credential and mismatched replay tenant deny", () => {
  for (const override of [
    { S3RCH_STATEMENT_SOURCE_SCOPE: undefined },
    withSecretFiles({ S3RCH_SERVICE_CREDENTIAL: undefined }),
    { S3RCH_IDENTITY_REPLAY_TENANT_ID: "11234567-89ab-cdef-0123-456789abcdef" },
  ]) assert.throws(() => agentSessionConfig({ ...acl, ...override }));
});
