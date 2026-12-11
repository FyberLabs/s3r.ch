import { terminalTokenClaims, verifyTerminalToken } from "./terminal-run";
import { parseLinkedCredential, type LinkedSessionAdmission } from "./linked-session-admission";
import { createIdentityTokenVerifier } from "./sea-session-verifier";
import { lengthPrefixed, parseAgentDelegation, parseAgentRevocation, parsePrincipalId, verifyAgentDelegation, verifyKeySignature,
  type ResolutionContext } from "sociacl-ids";
import { normalizeLowS, resolveOwnerChain } from "sociacl-ids/owner-chain";
import { randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { isForumSignature } from "sociacl-ids/forum-signatures";
import { isSeaPubkey } from "./forum-check";
import type { lookupSessionPrincipal } from "./resolve-session-principal";
import type { IdentityReplay } from "./spanopticon-replay-server";

const challengeSignaturePrefix = "SociACL.forum.v1.ES384.";
const challengeSignatureDomain = "sociacl-forum-signature-v1/ES384";
const maxConcurrentChallengeVerifications = 16;
let activeChallengeVerifications = 0;

async function verifyChallengeSignature(challenge: string, signature: unknown, key: string, maxLength: number): Promise<boolean> {
  if (!isForumSignature(signature) || signature.length > maxLength ||
      activeChallengeVerifications >= maxConcurrentChallengeVerifications) return false;
  const signatureEnd = challengeSignaturePrefix.length + 128;
  const payload = signature.slice(signatureEnd + 1);
  if (payload !== JSON.stringify(challenge)) return false;
  const encoded = signature.slice(challengeSignaturePrefix.length, signatureEnd);
  const canonical = normalizeLowS(encoded);
  if (!canonical.ok || canonical.value !== encoded) return false;
  const transcript = lengthPrefixed([challengeSignatureDomain, key, payload]);
  if (!transcript.ok) return false;
  const [x, y] = key.split(".");
  activeChallengeVerifications++;
  try {
    const publicKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-384", x, y },
      { name: "ECDSA", namedCurve: "P-384" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-384" }, publicKey,
      Buffer.from(encoded, "base64url"), new Uint8Array(transcript.value));
  } catch {
    return false;
  } finally {
    activeChallengeVerifications--;
  }
}

/** Trusted service adapter, never a request body or unverified mesh response.
 * It must return complete current owner history and delegation revocations.
 * A missing/unavailable source denies; [] is allowed only for verified absence.
 */
export type AgentDelegationSource = (id: string, at: number) => Promise<Readonly<{
  completeThrough: number; delegation: unknown; rotations: readonly unknown[];
  context: Omit<ResolutionContext, "now">; revocations: readonly unknown[]; ownerChain?: boolean;
}> | null>;
function verifyOwnerChainDelegation(parsed: Extract<ReturnType<typeof parseAgentDelegation>, { ok: true }>["value"],
  snapshot: NonNullable<Awaited<ReturnType<AgentDelegationSource>>>, audience: string, scopes: readonly string[], at: number) {
  const { delegation, bytes, id } = parsed;
  const { principal, issuedAt, expiresAt } = delegation;
  if (delegation.audience !== audience || issuedAt > at || expiresAt <= at ||
      !scopes.every(scope => delegation.scopes.includes(scope))) throw Error("Invalid delegation authority");
  const chain = resolveOwnerChain(principal, snapshot.rotations, { now: at, policy: { clockSkewSeconds: 0 } });
  if (!chain.ok || chain.diagnostics.length || chain.value.rotations.length !== snapshot.rotations.length) {
    throw Error("Invalid delegation history");
  }
  const keyAt = (time: number) => chain.value.rotations.findLast(row => row.issuedAt <= time)?.nextKey ?? principal;
  if (keyAt(issuedAt) !== chain.value.currentKey || !verifyKeySignature(chain.value.currentKey, delegation.sig, bytes).ok) {
    throw Error("Invalid delegation signature");
  }
  if (snapshot.revocations.length > 1024) throw Error("Invalid delegation cancellations");
  for (const raw of snapshot.revocations) {
    const parsedRevocation = parseAgentRevocation(raw);
    if (!parsedRevocation.ok) throw Error("Invalid delegation cancellation");
    const { revocation, bytes: revocationBytes } = parsedRevocation.value;
    if (revocation.principal !== principal || revocation.issuedAt > at ||
        revocation.delegationId === id) throw Error("Invalid delegation authority");
    const key = keyAt(revocation.issuedAt);
    // A retained cancellation can precede a rotation recorded in the same second.
    const previous = chain.value.rotations.findLast(row => row.issuedAt < revocation.issuedAt)?.nextKey ?? principal;
    if (!verifyKeySignature(key, revocation.sig, revocationBytes).ok &&
        (key === previous || !verifyKeySignature(previous, revocation.sig, revocationBytes).ok)) {
      throw Error("Invalid delegation cancellation");
    }
  }
  return delegation;
}

type HumanExchangeResult = { status: "issued"; token: string } | { status: "unauthorized" | "unavailable" };
const denied = { status: "unauthorized" } as const;
const unavailable = { status: "unavailable" } as const;

const idPattern = /^[0-9a-f]{64}$/;
function agentScopes(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32 ||
      !value.every((s, i) => typeof s === "string" && /^[a-z][a-z0-9:-]{0,63}$/.test(s) && (!i || value[i - 1] < s))) throw Error("Invalid agent scopes");
  return Object.freeze([...value]);
}

/** Server-side proof-of-possession sessions. consume must atomically record a
 * previously unused challenge ID until expiresAt, across all service instances.
 * Failure or unavailable storage must return false or throw, never grant reuse.
 * Human exchanges require a complete current-principal authority lookup.
 */
export function createIdentitySessions(input: {
  origin: string; secret: string;
  challengeDomain?: string;
  consume(id: string, expiresAt: number): Promise<boolean>;
  claimReplay?: IdentityReplay["claim"];
  clock?: () => number;
  delegationSource?: AgentDelegationSource;
  linkedAdmission?: LinkedSessionAdmission;
  principalAuthority?: typeof lookupSessionPrincipal;
  waitForAuthorityRetry?: () => Promise<void>;
}) {
  if (typeof input.secret !== "string" || new TextEncoder().encode(input.secret).length < 32) throw Error("Explicit identity session configuration required");
  const origin = new URL(input.origin);
  if (origin.origin !== input.origin || origin.protocol !== "https:") throw Error("Canonical HTTPS origin required");
  const secret = new TextEncoder().encode(input.secret), issuer = origin.origin, audience = issuer;
  const consume = input.consume, clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  if (input.challengeDomain !== undefined && !/^[0-9a-f]{64}$/.test(input.challengeDomain)) throw Error("Invalid challenge storage domain");
  const domain = input.challengeDomain === undefined ? "" : ":" + input.challengeDomain;
  const challengeType = "s3rch-identity-challenge-v1" + domain, sessionType = "s3rch-identity-session-v1";
  async function token(type: string, key: string, ttl: number, extra: Record<string, unknown> = {}, ceiling = Number.MAX_SAFE_INTEGER) {
    const now = clock(), expiresAt = Math.min(now + ttl, ceiling);
    if (!Number.isSafeInteger(now) || now < 0 || expiresAt <= now) throw Error("Invalid issuance time");
    return new SignJWT({ ...extra, ...await terminalTokenClaims({ kind: type, subject: typeof extra.agent === "string" ? extra.agent : key }) }).setSubject(key).setProtectedHeader({ alg: "HS256", typ: type })
      .setIssuer(issuer).setAudience(audience).setIssuedAt(now).setExpirationTime(expiresAt)
      .setJti(randomBytes(32).toString("hex")).sign(secret);
  }
  async function humanSession(key: string, checkProof: () => Promise<unknown>,
    revalidateClaim = checkProof): Promise<HumanExchangeResult> {
    if (!input.principalAuthority) return unavailable;
    for (let attempt = 0; attempt < 3; attempt++) {
      // A lookup that crossed its evaluation boundary can leave very little
      // of the current second for another full snapshot and verification.
      if (attempt > 0) await input.waitForAuthorityRetry?.();
      await revalidateClaim();
      const at = clock();
      const owner = await input.principalAuthority(key, at).catch(() => ({ ok: false, reason: "unavailable" } as const));
      if (clock() !== at) continue;
      if (!owner.ok) return { status: owner.reason };
      await checkProof();
      if (clock() !== at) continue;
      return { status: "issued", token: await token(sessionType, key, 300, { principal: owner.principal }) };
    }
    return unavailable;
  }
  if (input.linkedAdmission && input.linkedAdmission.origin !== issuer) throw Error("Linked admission origin mismatch");
  const linkedType = "s3rch-linked-challenge-v2" + domain;
  async function linkedClaims(value: string) {
    if (typeof value !== "string" || value.length > 4096) throw Error("Invalid linked challenge");
    const now = clock();
    const { payload } = await jwtVerify(value, secret, { algorithms: ["HS256"], typ: linkedType,
      issuer, audience, currentDate: new Date(now * 1000), requiredClaims: ["sub", "iat", "exp", "jti"] });
    const credential = parseLinkedCredential(payload.credential);
    if (!credential || payload.linkId !== undefined || typeof payload.sub !== "string" || !idPattern.test(payload.sub) ||
        !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || payload.iat! > now || payload.exp! - payload.iat! !== 60 ||
        typeof payload.jti !== "string" || !idPattern.test(payload.jti)) throw Error("Invalid linked challenge");
    await verifyTerminalToken(payload, { kind: linkedType, subject: payload.sub });
    return { credential, token: value, id: payload.jti, issuedAt: payload.iat!, expiresAt: payload.exp! };
  }
  const claims = createIdentityTokenVerifier({ origin: issuer, secret: input.secret, clock }).claims;
  const agentChallengeType = "s3rch-agent-challenge-v1" + domain, agentSessionType = "s3rch-agent-session-v1";
  const delegationSource = input.delegationSource;
  async function delegation(id: string, scopes: readonly string[]) {
    if (typeof id !== "string" || !idPattern.test(id) || !delegationSource) throw Error("Delegation unavailable");
    const at = clock(), snapshot = await delegationSource(id, at);
    if (!snapshot || !Number.isSafeInteger(snapshot.completeThrough) || snapshot.completeThrough < at || clock() !== at) throw Error("Stale delegation source");
    const parsed = parseAgentDelegation(snapshot.delegation);
    if (!parsed.ok || parsed.value.id !== id) throw Error("Invalid delegation");
    if (snapshot.ownerChain) {
      const grant = verifyOwnerChainDelegation(parsed.value, snapshot, audience, scopes, at);
      if (clock() !== at) throw Error("Stale delegation source");
      return grant;
    }
    const result = verifyAgentDelegation(parsed.value.delegation, snapshot.rotations, { ...snapshot.context, now: at },
      { audience, agent: parsed.value.delegation.agent, scopes, revocations: snapshot.revocations });
    if (!result.ok || clock() !== at) throw Error("Invalid delegation authority");
    return result.value.delegation;
  }
  async function agentClaims(value: string, type: string, maximum: number) {
    if (typeof value !== "string" || value.length > 8192) throw Error("Invalid agent token");
    const now = clock();
    const { payload } = await jwtVerify(value, secret, { algorithms: ["HS256"], typ: type,
      issuer, audience, currentDate: new Date(now * 1000), requiredClaims: ["sub", "iat", "exp", "jti"] });
    if (!parsePrincipalId(payload.sub).ok || !parsePrincipalId(payload.agent).ok ||
        typeof payload.delegationId !== "string" || !idPattern.test(payload.delegationId) ||
        typeof payload.jti !== "string" || !idPattern.test(payload.jti) ||
        !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || payload.iat! > now ||
        payload.exp! <= payload.iat! || payload.exp! - payload.iat! > maximum) throw Error("Invalid agent claims");
    await verifyTerminalToken(payload, { kind: type, subject: payload.agent as string });
    return { principal: payload.sub!, agent: payload.agent as string, delegationId: payload.delegationId,
      scopes: agentScopes(payload.scopes), id: payload.jti, expiresAt: payload.exp! };
  }
  async function currentAgent(proof: Awaited<ReturnType<typeof agentClaims>>) {
    const record = await delegation(proof.delegationId, proof.scopes);
    if (record.principal !== proof.principal || record.agent !== proof.agent || proof.expiresAt > record.expiresAt) throw Error("Delegation mismatch");
    return record;
  }
  async function agentToken(type: string, id: string, scopes: readonly string[], maximum: number) {
    const record = await delegation(id, scopes);
    const ttl = Math.min(maximum, record.expiresAt - clock());
    if (ttl <= 0) throw Error("Expired delegation");
    return token(type, record.principal, ttl, { agent: record.agent, delegationId: id, scopes }, record.expiresAt);
  }
  async function exchangeResult(challenge: string, signature: string): Promise<HumanExchangeResult> {
    try {
      const proof = await claims(challenge, challengeType, 60);
      if (!await verifyChallengeSignature(challenge, signature, proof.key, 16384)) return denied;
      await claims(challenge, challengeType, 60);
      if (!input.principalAuthority) return unavailable;
      // Atomically claim the proof before any protected owner lookup. Internal
      // rollover retries share that claim and never consume it again.
      let claim;
      try {
        claim = input.claimReplay ? await input.claimReplay(proof.id, proof.expiresAt)
          : await consume(proof.id, proof.expiresAt) ? "claimed" : "rejected";
      } catch { return unavailable; }
      if (claim === "unavailable") return unavailable;
      if (claim !== "claimed") return denied;
      return await humanSession(proof.key, () => claims(challenge, challengeType, 60));
    } catch { return denied; }
  }
  return Object.freeze({
    /** Backend-only broker input: cryptographically verify the original challenge. */
    linkedProofChallenge: linkedClaims,
    async linkedChallenge(value: unknown): Promise<string | null> {
      try {
        const credential = parseLinkedCredential(value);
        if (!credential || !input.linkedAdmission) return null;
        // No authority lookup or identity-dependent response before credential proof.
        const challenge = await token(linkedType, randomBytes(32).toString("hex"), 60, { credential });
        return challenge.length <= 4096 ? challenge : null;
      } catch { return null; }
    },
    async exchangeLinked(challenge: string, credentialProof: unknown): Promise<string | null> {
      try {
        const admission = input.linkedAdmission;
        if (!admission) return null;
        const proof = await linkedClaims(challenge);
        if (!await admission.verify(proof.credential, credentialProof, proof, clock())) return null;
        let selected: { key: string; linkId: string } | undefined;
        async function current() {
          await linkedClaims(challenge);
          const at = clock(), resolved = await admission!.resolve(proof.credential, at);
          if (clock() !== at || !resolved || (selected && (resolved.key !== selected.key || resolved.linkId !== selected.linkId))) throw Error("Linked authority changed");
          selected = resolved;
          await linkedClaims(challenge);
          if (clock() !== at) throw Error("Linked authority stale");
        }
        await current();
        if (!await consume(proof.id, proof.expiresAt)) return null;
        const result = await humanSession(selected!.key, () => linkedClaims(challenge), async () => {
          if (!await admission.verify(proof.credential, credentialProof, proof, clock())) throw Error("Linked credential stale");
          await current();
        });
        return result.status === "issued" ? result.token : null;
      } catch { return null; }
    },
    /** Caller-selected scopes may only narrow the signed grant. This challenge
     * is signed by the agent, not the delegating owner. It grants no object ACL. */
    async agentChallenge(id: string, requestedScopes: readonly string[]): Promise<string | null> {
      try { return await agentToken(agentChallengeType, id, agentScopes(requestedScopes), 60); } catch { return null; }
    },
    async exchangeAgent(challenge: string, signature: string): Promise<string | null> {
      try {
        const proof = await agentClaims(challenge, agentChallengeType, 60);
        await currentAgent(proof);
        if (!await verifyChallengeSignature(challenge, signature, proof.agent, 32768)) return null;
        await agentClaims(challenge, agentChallengeType, 60);
        if (!await consume(proof.id, proof.expiresAt)) return null;
        await agentClaims(challenge, agentChallengeType, 60);
        return await agentToken(agentSessionType, proof.delegationId, proof.scopes, 300);
      } catch { return null; }
    },
    async authenticateAgent(value: string, requiredScopes: readonly string[], noncePrefix?: string) {
      try {
        const wanted = agentScopes(requiredScopes), proof = await agentClaims(value, agentSessionType, 300);
        if (!wanted.every(scope => proof.scopes.includes(scope))) return null;
        const record = await currentAgent(proof);
        if (noncePrefix !== undefined && !record.nonce.startsWith(noncePrefix)) return null;
        await agentClaims(value, agentSessionType, 300);
        return Object.freeze({ principal: proof.principal, agent: proof.agent, scopes: proof.scopes, delegationId: proof.delegationId });
      } catch { return null; }
    },
    async challenge(key: string) {
      if (!isSeaPubkey(key)) throw Error("SEA pubkey required");
      // Sign this exact opaque string with signForumRecord(token, pair).
      return token(challengeType, key, 60);
    },
    exchangeResult,
    async exchange(challenge: string, signature: string): Promise<string | null> {
      const result = await exchangeResult(challenge, signature);
      return result.status === "issued" ? result.token : null;
    },
    async authenticate(value: string): Promise<{ key: string } | null> {
      try { return { key: (await claims(value, sessionType, 300)).key }; } catch { return null; }
    },
  });
}
