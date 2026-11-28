/** Isolated unit/nightly fixture. Synthetic signing keys and complete single-account
 * source substitute for unavailable hosted authority; never deployed. */
import { privateKeyToAccount } from "viem/accounts";
import { decodeJwt, importJWK, SignJWT } from "jose";
import { parseEip55, parseOidcCredential, type UnsignedRecord } from "sociacl-ids-owner-chain";
import { ownerAccount, ownerCredentialBytes, ownerCredentialId, ownerKey, signOwnerCredential } from "../../lib/identity/fixtures/owner-credential";
import { recoveryId } from "../../lib/identity/forum-recovery-records";
import { createLinkedSessionAdmission, type LinkedCredential, type LinkedSessionSource } from "../../lib/identity/linked-session-admission";
import { createIdentitySessions } from "../../lib/identity/sea-session";
const origin = "https://s3r.ch", issuer = "https://id.example/realms/site", tenant = "01234567-89ab-cdef-0123-456789abcdef";
const b64 = (v: string | Uint8Array) => Buffer.from(v).toString("base64url");
const [x, y] = ownerKey(7).split(".");
const wallet = privateKeyToAccount(("0x" + "0".repeat(63) + "4") as `0x${string}`);
async function siwe(bytes: Uint8Array, at: number, nonce: string, uri = origin + "/identity/link") {
  const message = `s3r.ch wants you to sign in with your Ethereum account:\n${wallet.address}\n\nSociACL link: ${await recoveryId(bytes)}\n\nURI: ${uri}\nVersion: 1\nChain ID: 1\nNonce: ${nonce}\nIssued At: ${new Date(at * 1000).toISOString().replace('.000Z', 'Z')}`;
  return { message, signature: await wallet.signMessage({ message }) };
}
export async function linkedCredentialFixture(kind: "wallet" | "oidc", owner = 101, issuedAt = 100, signer = owner) {
  const principal = ownerKey(owner);
  const credential: LinkedCredential = kind === "wallet" ? { kind, address: wallet.address } : { kind, iss: issuer, tenant, sub: "person" };
  const base = { v: 1 as const, principal, issuedAt, nonce: "unitNonce123" };
  const address = parseEip55(wallet.address);
  const oidc = parseOidcCredential({ iss: issuer, tenant, sub: "person" });
  if (!address.ok || !oidc.ok) throw Error("Invalid fixture credential");
  const record: UnsignedRecord = kind === "wallet" ? { ...base, kind, address: address.value } :
    { ...base, kind, cred: oidc.value };
  const ownerSig = signOwnerCredential(record, signer);
  const link = { ...record, ownerSig, ...(kind === "wallet" ? {
    siwe: await siwe(ownerCredentialBytes(record), issuedAt, base.nonce)
  } : {}) };
  return { credential, link, id: ownerCredentialId(record), principal };
}

export async function linkedSessionFixture(kind: "wallet" | "oidc") {
  const { credential, link, id, principal } = await linkedCredentialFixture(kind);
  let now = 200, available = true, stale = false, missingHistory = false, rotated = false;
  let links: unknown[] = [link], revocations: unknown[] = [], twoOwners = false;
  const key = await importJWK({ kty: "EC", crv: "P-256", x, y, d: b64(Uint8Array.from({length: 32}, (_, i) => i === 31 ? 7 : 0)) }, "ES256");
  const verificationKey = await importJWK({ kty: "EC", crv: "P-256", x, y }, "ES256");
  const source: LinkedSessionSource = { async read(_, at) {
    const account = { ...ownerAccount(101, rotated ? { signer: 102, at } : undefined), revocations };
    const accounts = missingHistory ? [] : twoOwners ? [account, ownerAccount(102)] : [account];
    return available ? { completeThrough: at - (stale ? 1 : 0), links, accounts } : null;
  } };
  const admission = createLinkedSessionAdmission({ source, origin, walletChainIds: ["1"],
    oidc: [{ issuer, tenant, clientId: "site", tenantClaim: "tenant_id", key: verificationKey }] });
  const used = new Set<string>();
  let afterConsume = () => {};
  const options = { origin, secret: "unit-only-issuer-secret".repeat(3), clock: () => now, linkedAdmission: admission,
    consume: async (id: string) => { if (used.has(id)) return false; used.add(id); afterConsume(); return true; } };
  const sessions = createIdentitySessions(options);
  async function proof(challenge: string, overrides: Record<string, unknown> = {}) {
    const c = decodeJwt(challenge);
    if (kind === "wallet") return siwe(new TextEncoder().encode(challenge), c.iat!, c.jti!, origin + "/api/identity/sea/linked-exchange");
    return { idToken: await new SignJWT({ sub: "person", iss: issuer, aud: "site", tenant_id: tenant, nonce: c.jti, auth_time: now, ...overrides })
      .setIssuedAt(now).setExpirationTime(now + 60).setProtectedHeader({ alg: "ES256" }).sign(key) };
  }
  function revoke() {
    const row = { v: 1 as const, kind: "revoke" as const, principal, linkId: id, issuedAt: now };
    revocations = [{ ...row, ownerSig: signOwnerCredential(row, 101) }];
  }
  async function conflict(replace = false) {
    const { link: other } = await linkedCredentialFixture(kind, replace ? 101 : 102, 101);
    twoOwners = !replace;
    links = replace ? [other] : [link, other];
  }
  return { signWalletMessage: (message: string) => wallet.signMessage({ message }), conflict: () => conflict(), replace: () => conflict(true), rotate: () => { rotated = true; }, credential, principal, sessions, options, proof, revoke, source, used, admission,
    advance: () => { now += 60; }, unavailable: () => { available = false; }, stale: () => { stale = true; },
    missing: () => { links = []; }, badHistory: () => { missingHistory = true; }, tamper: () => { links = [{ ...link, ownerSig: "invalid" }]; },
    async signAsProvider() { links = [(await linkedCredentialFixture(kind, 101, 100, 7)).link]; },
    onConsume: (fn: () => void) => { afterConsume = fn; } };
}
