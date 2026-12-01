import { parsePrincipalId, type OwnerSignOffEvidence, type PrincipalId } from "sociacl-ids";
import { recoveryObject } from "./forum-recovery-records";

const hasFields = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export type ForumAcceptancePolicy = Readonly<{ audience: string; observerKeys: readonly PrincipalId[] }>;

export function forumAcceptancePolicy(value: unknown): ForumAcceptancePolicy | undefined {
  const policy = recoveryObject(value);
  if (!policy || !hasFields(policy, ["audience", "observerKeys"]) ||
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
  if (!record || !hasFields(record, ["acceptedAt", "observerKey", "sig"])) return;
  const key = parsePrincipalId(record.observerKey);
  if (!key.ok || !policy.observerKeys.includes(key.value)) return;
  return { audience: policy.audience, observerKey: key.value, receipt: { acceptedAt: record.acceptedAt, sig: record.sig } };
}
