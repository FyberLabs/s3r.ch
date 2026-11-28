import { parseEip55 } from "sociacl-ids-owner-chain";
import { resolveOwnerCredential, type OwnerCredentialSnapshot } from "./owner-credential-resolution";
import type { ForumSiwePolicy } from "./forum-siwe";

/** An independently authenticated source, NOT a browser/peer supplied snapshot.
 * read must return every candidate for this wallet and every relevant account's
 * history/revocations at the requested instant. It must return null if coverage
 * or freshness cannot be established. An owner-scoped ACL snapshot or local
 * IndexedDB link does not satisfy this contract. No such live source is assumed.
 */
export type StartupWalletSource = Readonly<{
  read(wallet: string, at: number, signal: AbortSignal): Promise<OwnerCredentialSnapshot | null>;
}>;
export type StartupWalletResolution =
  | Readonly<{ ok: true; binding: Readonly<{ wallet: string; principal: string; sea_public_key: string; evaluated_at: number }> }>
  | Readonly<{ ok: false; reason: "bad-input" | "source-unavailable" | "invalid-evidence" | "missing-history" | "no-account" | "multiple-accounts" | "stale" }>;

/** Read-only staging primitive. The source is injected by trusted deployment
 * code, never selected by a request or evidence document. No publication,
 * enrollment, key access, caching, or newest-account selection occurs here.
 * Results are evaluation-time bindings, not login or provisioning capabilities.
 */
export function createStartupWalletResolver(source: StartupWalletSource | null,
  walletPolicy: Omit<ForumSiwePolicy, "pinnedOidcIssuers">,
  clock = () => Math.floor(Date.now() / 1000)) {
  const policy = structuredClone(walletPolicy);
  return async (wallet: string, signal: AbortSignal = AbortSignal.timeout(5000)): Promise<StartupWalletResolution> => {
    const deny = (reason: Extract<StartupWalletResolution, { ok: false }>["reason"]): StartupWalletResolution => Object.freeze({ ok: false, reason });
    try {
      if (!parseEip55(wallet).ok) return deny("bad-input");
      const at = clock();
      if (!Number.isSafeInteger(at) || at < 0) return deny("bad-input");
      if (!source) return deny("source-unavailable");
      signal.throwIfAborted();
      // Bound even an unavailable source that fails to honor cancellation.
      const raw = await new Promise<OwnerCredentialSnapshot | null>((resolve, reject) => {
        const abort = () => reject(Error("Source read cancelled"));
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        Promise.resolve().then(() => { signal.throwIfAborted(); return source.read(wallet, at, signal); })
          .then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
      });
      signal.throwIfAborted();
      if (clock() !== at) return deny("stale");
      if (!raw) return deny("source-unavailable");
      const resolution = await resolveOwnerCredential({ kind: "wallet", address: wallet }, structuredClone(raw), at, policy, signal);
      signal.throwIfAborted();
      if (clock() !== at) return deny("stale");
      if (!resolution.ok) return deny(resolution.reason);
      const { principal, key } = resolution.value;
      return Object.freeze({ ok: true, binding: Object.freeze({ wallet, principal, sea_public_key: key, evaluated_at: at }) });
    } catch { return deny("source-unavailable"); }
  };
}
