import { parsePrincipalId, type OwnerSignOffEvidence, type PrincipalId } from "sociacl-ids";
import { recoveryObject } from "./forum-recovery-records";

export type ForumAcceptancePolicy = Readonly<{ audience: string; observerKeys: readonly PrincipalId[] }>;

export function forumAcceptancePolicy(value: unknown): ForumAcceptancePolicy | undefined {
  const policy = recoveryObject(value);
  if (!policy || Object.keys(policy).sort().join() !== "audience,observerKeys" ||
      typeof policy.audience !== "string" || !/^[A-Za-z0-9.:/_-]{1,256}$/.test(policy.audience) ||
      !Array.isArray(policy.observerKeys) || policy.observerKeys.length < 1 || policy.observerKeys.length > 8) return;
  const keys = policy.observerKeys.map(key => parsePrincipalId(key));
  if (!keys.every(key => key.ok)) return;
  const observerKeys = [...new Set(keys.flatMap(key => key.ok ? [key.value] : []))];
  if (observerKeys.length !== policy.observerKeys.length) return;
  return Object.freeze({ audience: policy.audience, observerKeys: Object.freeze(observerKeys) });
}

/** Resolve observer trust from config only. Wire data selects a configured observer. */
export function ownerAcceptanceEvidence(policy: ForumAcceptancePolicy, value: unknown): OwnerSignOffEvidence | undefined {
  const record = recoveryObject(value);
  if (!record || Object.keys(record).sort().join() !== "acceptedAt,observerKey,sig") return;
  const key = parsePrincipalId(record.observerKey);
  if (!key.ok || !policy.observerKeys.includes(key.value)) return;
  return { audience: policy.audience, observerKey: key.value, receipt: { acceptedAt: record.acceptedAt, sig: record.sig } };
}
