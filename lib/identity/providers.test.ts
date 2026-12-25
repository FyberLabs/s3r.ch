import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { oauthPkceCookieName } from "./cookies";
import {
  findOidcProvider,
  normalizeProviderUrl,
  decodeProviderSubject,
  providerSubject,
  publicLoginProviders,
  readLoginProviders,
} from "./providers";

// Logins pin the provider issuer in the link store; keep this file's store
// separate from other test files running in parallel.

const OTHER = {
  id: "partner",
  kind: "oidc",
  label: "Partner org",
  issuer: "https://login.partner.example/realms/main",
  clientId: "s3rch",
};

function listEnv(entries: unknown[]): Record<string, string> {
  return { S3RCH_LOGIN_PROVIDERS: JSON.stringify(entries), NODE_ENV: "test" };
}

describe("login provider list", () => {
  it("defaults to SIWE only when nothing is configured", () => {
    assert.deepEqual(readLoginProviders({}), {
      providers: [{ id: "siwe", kind: "siwe", label: "Wallet" }],
      errors: [],
    });
  });

  it("adds the default OIDC provider from S3RCH_OAUTH_ISSUER", () => {
    const { providers } = readLoginProviders({
      S3RCH_OAUTH_ISSUER: "https://auth.example.org/realms/controlplane/",
      S3RCH_OAUTH_WALLET_URL: "https://api.example.org/auth/siwe/me",
    });
    assert.equal(providers.length, 2);
    const oidc = providers[1];
    assert.equal(oidc.kind, "oidc");
    if (oidc.kind !== "oidc") return;
    assert.equal(oidc.id, "spanopticon");
    assert.equal(oidc.issuer, "https://auth.example.org/realms/controlplane");
    assert.equal(oidc.clientId, "s3rch-web");
    assert.equal(oidc.walletLookupUrl, "https://api.example.org/auth/siwe/me");
    assert.equal(oidc.tokenEndpoint, "https://auth.example.org/realms/controlplane/protocol/openid-connect/token");
    const slash = readLoginProviders({
      S3RCH_OAUTH_ISSUER: "https://auth.example.org/realms/controlplane",
      S3RCH_OAUTH_WALLET_URL: "https://api.example.org/auth/siwe/me/",
    }).providers[1];
    assert.equal(slash.kind === "oidc" && slash.walletLookupUrl, "https://api.example.org/auth/siwe/me/");
  });

  it("reads an explicit list and always keeps SIWE", () => {
    const { providers, errors } = readLoginProviders(listEnv([OTHER]));
    assert.deepEqual(providers.map((p) => p.id), ["siwe", "partner"]);
    assert.equal(errors.length, 1);
  });

  it("drops invalid entries instead of trusting them", () => {
    const { providers, errors } = readLoginProviders(
      listEnv([
        { id: "siwe", kind: "siwe" },
        { id: "plain", kind: "oidc", issuer: "http://login.example.org" },
        { id: "Bad Id", kind: "oidc", issuer: "https://login.example.org" },
        { id: "partner", kind: "saml", issuer: "https://login.example.org" },
        OTHER,
        OTHER,
      ]),
    );
    assert.deepEqual(providers.map((p) => p.id), ["siwe", "partner"]);
    assert.equal(errors.length, 4);
  });

  it("treats malformed JSON as SIWE only", () => {
    const result = readLoginProviders({ S3RCH_LOGIN_PROVIDERS: "{" });
    assert.deepEqual(result.providers.map((p) => p.id), ["siwe"]);
    assert.match(result.errors[0], /not valid JSON/);
  });

  it("allows custom endpoints for non-Keycloak providers", () => {
    const provider = findOidcProvider(
      listEnv([
        {
          ...OTHER,
          authorizationEndpoint: "https://login.partner.example/oauth2/authorize",
          tokenEndpoint: "https://login.partner.example/oauth2/token",
          jwksUri: "https://login.partner.example/oauth2/keys",
        },
      ]),
    );
    assert.equal(provider?.authorizationEndpoint, "https://login.partner.example/oauth2/authorize");
    assert.equal(provider?.jwksUri, "https://login.partner.example/oauth2/keys");
  });

  it("normalizes URLs and refuses credentials, queries and plain http", () => {
    assert.equal(normalizeProviderUrl("https://a.example/x/"), "https://a.example/x");
    assert.equal(normalizeProviderUrl("http://localhost:8081/realms/x"), "http://localhost:8081/realms/x");
    assert.equal(normalizeProviderUrl("http://a.example"), null);
    assert.equal(normalizeProviderUrl("https://u:p@a.example"), null);
    assert.equal(normalizeProviderUrl("https://a.example/#x"), null);
    assert.equal(normalizeProviderUrl("https://a.example/" + "x".repeat(2040)), null);
  });

  it("keeps existing UUID account keys unchanged", () => {
    const uuid = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";
    assert.equal(providerSubject({ id: "spanopticon" }, uuid), uuid);
    assert.equal(providerSubject({ id: "spanopticon" }, "abc"), "abc");
  });

  it("encodes colon-shaped subjects instead of refusing them", () => {
    assert.equal(providerSubject({ id: "spanopticon" }, "partner:abc"), "spanopticon:partner%3Aabc");
    assert.equal(providerSubject({ id: "partner" }, "abc"), "partner:abc");
    assert.equal(providerSubject({ id: "partner" }, "a:b"), "partner:a%3Ab");
    assert.equal(decodeProviderSubject("spanopticon:partner%3Aabc").sub, "partner:abc");
  });

  it("accepts LDAP-style f:<provider>:<user> subjects", () => {
    const sub = "f:3a1c9e2b-0d4f-4c1e-9f7a-2b6d8e0c1a55:jdoe";
    const key = providerSubject({ id: "spanopticon" }, sub);
    assert.equal(key, `spanopticon:${encodeURIComponent(sub)}`);
    assert.deepEqual(decodeProviderSubject(key), { provider: "spanopticon", sub });
    assert.equal(providerSubject({ id: "spanopticon" }, sub), key, "stable");
  });

  it("never lets one provider's subject equal another provider's key", () => {
    const attempts: Array<[string, string]> = [
      ["spanopticon", "partner:abc"],
      ["partner", "abc"],
      ["spanopticon", "partner%3Aabc"],
      ["partner", "x:abc"],
      ["partner:x", "abc"],
      ["spanopticon", "spanopticon:abc"],
      ["spanopticon", "abc"],
      ["spanopticon", "0x" + "a".repeat(40)],
      ["partner", "%h" + "A".repeat(43)],
      ["partner", "y".repeat(400)],
      ["partner", "y".repeat(401)],
      ["spanopticon", "a b"],
      ["spanopticon", "a%20b"],
    ];
    const keys = new Map<string, string>();
    for (const [id, sub] of attempts) {
      const key = providerSubject({ id }, sub);
      assert.ok(key.length <= 256, key);
      const prev = keys.get(key);
      assert.equal(prev, undefined, `${id}/${sub} collides with ${prev}`);
      keys.set(key, `${id}/${sub}`);
    }
  });

  it("hashes keys that would exceed the store limit", () => {
    assert.equal(providerSubject({ id: "partner" }, "x".repeat(248)), `partner:${"x".repeat(248)}`);
    const long = providerSubject({ id: "partner" }, "x".repeat(249));
    assert.match(long, /^partner:%h[A-Za-z0-9_-]{43}$/);
    assert.equal(providerSubject({ id: "partner" }, "x".repeat(249)), long);
    assert.equal(decodeProviderSubject(long).sub, null);
    assert.match(providerSubject({ id: "spanopticon" }, "z".repeat(257)), /^spanopticon:%h/);
  });

  it("reserves the siwe id for wallet sign-in", () => {
    const { providers, errors } = readLoginProviders(
      listEnv([{ id: "siwe", kind: "oidc", issuer: "https://login.example.org" }, { id: "wallet", kind: "siwe" }]),
    );
    assert.deepEqual(providers.map((p) => p.id), ["siwe"]);
    assert.equal(providers[0].kind, "siwe");
    assert.ok(errors.some((e) => /reserved/.test(e)));
  });

  it("keeps explicit endpoints exactly as written", () => {
    const provider = findOidcProvider(listEnv([{ ...OTHER, tokenEndpoint: "https://login.partner.example/oauth/token/" }]));
    assert.equal(provider?.tokenEndpoint, "https://login.partner.example/oauth/token/");
  });

  it("keeps an explicit issuer exactly, including a trailing slash", () => {
    const provider = findOidcProvider(listEnv([{ ...OTHER, issuer: "https://login.example.org/tenant/" }]));
    assert.equal(provider?.issuer, "https://login.example.org/tenant/");
    assert.equal(provider?.tokenEndpoint, "https://login.example.org/tenant/protocol/openid-connect/token");
  });

  it("exposes ids, kinds and labels only", () => {
    assert.deepEqual(publicLoginProviders(listEnv([{ id: "siwe", kind: "siwe" }, OTHER])), [
      { id: "siwe", kind: "siwe", label: "Wallet" },
      { id: "partner", kind: "oidc", label: "Partner org" },
    ]);
  });
});

