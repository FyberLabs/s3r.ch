"use client";

import { exportOperatorBinding, operatorBindingDomain } from "@/lib/identity/operator-binding-export";
import { enrollmentMessage } from "@/lib/identity/browser-login";
import { readUnlockedMeshPair, readUnlockedMeshRevision } from "@/lib/identity/unlocked-mesh";
import { exportOwnerLinkEvidence } from "@/lib/identity/owner-link-evidence";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signOut, startLogin } from "@/lib/identity/browser-login";
import {
  useConnect,
  useConnection,
  useConnectors,
  useDisconnect,
  useSignMessage,
} from "wagmi";
import { IdentityProviders } from "@/components/IdentityProviders";
import {
  identitySessionChanged,
  sessionPrincipal,
  sessionSigningKey,
  useIdentitySessionState,
} from "./useIdentitySession";
import { SeeGrantControls } from "@/components/SeeGrantControls";
import { UserNodeControls } from "@/components/UserNodeControls";
import { useHeldConfirms } from "@/components/useHeldConfirms";
import { useMineUserOverlay } from "@/components/useMineUserOverlay";
import { SIWE_MESSAGE_TTL_MS } from "@/lib/identity/config";
import {
  getMeshKey,
  isPlaintextMeshKeyRecord,
  isWrappedMeshKeyRecord,
  type MeshKeyRecord,
} from "@/lib/identity/idb";
import {
  ensureLocalMeshKey,
  MeshKeySetupError,
  persistRewrappedMeshKey,
  persistWrappedMeshKey,
  readLocalMeshPair,
} from "@/lib/identity/mesh";
import { forgetUnlockedMeshPair, rememberUnlockedMeshPair } from "@/lib/identity/unlocked-mesh";
import {
  lookupEnsHeldClaimForSession,
  type EnsHeldClaim,
} from "@/lib/identity/ens";
import {
  lookupUnstoppableHeldClaimForSession,
  type UnstoppableHeldClaim,
} from "@/lib/identity/unstoppable";
import {
  emptyIndicators,
  lookupIndicatorsForSession,
  type PublicIndicators,
} from "@/lib/identity/indicators";
import { walletAgeAttempt } from "@/lib/identity/wallet-age-attempt";
import { buildSiweMessage } from "@/lib/identity/siwe";
import {
  HYPERMESH_WALLET_DECLINE_KEY,
  walletPromptForOAuth,
} from "@/lib/identity/wallet-prompt";
import {
  PrfUnavailableError,
  createPrfCredential,
  detectPrfAvailability,
  evaluatePrf,
} from "@/lib/identity/webauthn-prf";
import {
  base64UrlToBytes,
  buildSecondaryWrapStatement,
  encodePaperBackup,
  decodePaperBackup,
  quietPaperBackupError,
  randomPaperSecondaryKey,
  secondaryIkmFromWalletSignature,
  wrapSeaPair,
} from "@/lib/identity/wrap";
import { btnPrimary, btnSecondary, fieldMono, panel } from "@/lib/brand-ui";

const WRAP_UNAVAILABLE_COPY = "Save with passkey is not available in this browser.";

export function IdentityBar() {
  return (
    <IdentityProviders>
      <IdentityBarInner />
    </IdentityProviders>
  );
}

function IdentityBarInner() {
  const { address, chainId, isConnected } = useConnection();
  const { mutateAsync: connect, isPending: connecting } = useConnect();
  const connectors = useConnectors();
  const { mutate: disconnect } = useDisconnect();
  const { mutateAsync: signMessageAsync } = useSignMessage();

  const sessionState = useIdentitySessionState();
  const session = sessionState ?? null;
  const sessionLoading = sessionState === undefined;
  const evidenceSession = useRef(session?.address);
  evidenceSession.current = session?.address;
  const bindingContext = useRef({session, address});
  bindingContext.current = {session, address};
  const hadSession = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [meshLine, setMeshLine] = useState<string | null>(null);
  const [meshKind, setMeshKind] = useState<"plaintext" | "wrapped" | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [prfAvailable, setPrfAvailable] = useState<boolean | null>(null);
  const [ensClaim, setEnsClaim] = useState<string | null>(null);
  const [ensCachedFor, setEnsCachedFor] = useState<string | null>(null);
  const [unstoppableClaim, setUnstoppableClaim] = useState<string | null>(null);
  const [unstoppableCachedFor, setUnstoppableCachedFor] = useState<string | null>(
    null,
  );
  const [indicators, setIndicators] = useState<PublicIndicators>(emptyIndicators);
  const [indicatorsCachedFor, setIndicatorsCachedFor] = useState<string | null>(null);
  const [wrapWithPaper, setWrapWithPaper] = useState(false);
  const [paperPaste, setPaperPaste] = useState("");
  const [paperReveal, setPaperReveal] = useState<string | null>(null);
  useEffect(() => {
    void detectPrfAvailability().then((result) => {
      setPrfAvailable(result.available);
    });
  }, []);

  useEffect(() => {
    if (!session) {
      setEnsClaim(null);
      setEnsCachedFor(null);
      return;
    }
    if (ensCachedFor === session.address) return;
    const sessionAddress = session.address;
    let cancelled = false;
    void lookupEnsHeldClaimForSession({
      session,
      lookup: (address) => fetchEnsHeldClaim(address),
    })
      .then((claim) => {
        if (cancelled) return;
        setEnsClaim(claim.name);
        setEnsCachedFor(sessionAddress);
      })
      .catch(() => {
        if (cancelled) return;
        setEnsClaim(null);
        setEnsCachedFor(sessionAddress);
      });
    return () => {
      cancelled = true;
    };
  }, [session, ensCachedFor]);

  useEffect(() => {
    if (!session) {
      setUnstoppableClaim(null);
      setUnstoppableCachedFor(null);
      return;
    }
    if (unstoppableCachedFor === session.address) return;
    const sessionAddress = session.address;
    let cancelled = false;
    void lookupUnstoppableHeldClaimForSession({
      session,
      lookup: (address) => fetchUnstoppableHeldClaim(address),
    })
      .then((claim) => {
        if (cancelled) return;
        setUnstoppableClaim(claim.name);
        setUnstoppableCachedFor(sessionAddress);
      })
      .catch(() => {
        if (cancelled) return;
        setUnstoppableClaim(null);
        setUnstoppableCachedFor(sessionAddress);
      });
    return () => {
      cancelled = true;
    };
  }, [session, unstoppableCachedFor]);

  useEffect(() => {
    if (!session) {
      setIndicators(emptyIndicators());
      setIndicatorsCachedFor(null);
      return;
    }
    if (indicatorsCachedFor === session.address) return;
    const sessionAddress = session.address;
    let cancelled = false;
    void lookupIndicatorsForSession({
      session,
      lookup: (address) => fetchPublicIndicators(address),
    })
      .then((claims) => {
        if (cancelled) return;
        setIndicators(claims);
        setIndicatorsCachedFor(sessionAddress);
      })
      .catch(() => {
        if (cancelled) return;
        setIndicators(emptyIndicators());
        setIndicatorsCachedFor(sessionAddress);
      });
    return () => {
      cancelled = true;
    };
  }, [session, indicatorsCachedFor]);

  useEffect(() => {
    if (session) {
      hadSession.current = true;
      return;
    }
    if (hadSession.current) forgetUnlockedMeshPair();
    setWrapWithPaper(false);
    setPaperPaste("");
    setPaperReveal(null);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const address = session.address;
    void getMeshKey(address)
      .then((record) => {
        if (cancelled) return;
        if (record && isPlaintextMeshKeyRecord(record)) {
          rememberUnlockedMeshPair(address, record.seaPair);
        }
        setMeshKind((current) => {
          if (current) return current;
          if (isWrappedMeshKeyRecord(record)) return "wrapped";
          if (record) return "plaintext";
          return null;
        });
        setMeshLine((current) => {
          if (current) return current;
          if (isWrappedMeshKeyRecord(record)) return "Saved";
          if (record) return "Ready";
          return null;
        });
      })
      .catch(() => {
        // Private mode / missing IndexedDB — stay quiet.
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  const heldLookups = useMemo(
    () => ({
      ens: ensCachedFor === session?.address ? ensClaim : undefined,
      unstoppable:
        unstoppableCachedFor === session?.address ? unstoppableClaim : undefined,
      farcaster:
        indicatorsCachedFor === session?.address
          ? indicators.farcaster.name
          : undefined,
      lens:
        indicatorsCachedFor === session?.address
          ? indicators.lens.name
          : undefined,
      rss3:
        indicatorsCachedFor === session?.address
          ? indicators.rss3.name
          : undefined,
    }),
    [
      session?.address,
      ensCachedFor,
      ensClaim,
      unstoppableCachedFor,
      unstoppableClaim,
      indicatorsCachedFor,
      indicators.farcaster.name,
      indicators.lens.name,
      indicators.rss3.name,
    ],
  );
  const overlayPrincipal = session ? sessionPrincipal(session) : null;
  // Confirmation proofs remain bound to the credential that confirmed them.
  const confirms = useHeldConfirms(session?.address || null);
  const overlayLookups = useMemo(
    () => ({
      ...heldLookups,
      email: confirms.lookups.email,
      phone: confirms.lookups.phone,
      kyc: confirms.lookups.kyc,
    }),
    [
      heldLookups,
      confirms.lookups.email,
      confirms.lookups.phone,
      confirms.lookups.kyc,
    ],
  );
  const mineUser = useMineUserOverlay(overlayPrincipal, overlayLookups);

  async function onWrapWithPasskey() {
    if (!session) return;
    if (prfAvailable === false) {
      setMessage(WRAP_UNAVAILABLE_COPY);
      return;
    }
    if (!wrapWithPaper && !isConnected) {
      setMessage("Connect a wallet to save.");
      return;
    }
    setBusy(true);
    setMessage(null);
    setPaperReveal(null);
    const paperKey = wrapWithPaper ? randomPaperSecondaryKey() : null;
    try {
      const existing = await getMeshKey(session.address);
      if (!existing || !isPlaintextMeshKeyRecord(existing)) {
        throw new Error("Nothing to save.");
      }
      const prf = await createPrfCredential({
        address: session.address,
        host: window.location.host,
      });
      const secondary = paperKey
        ? {
            secondaryKey: paperKey,
            secondaryKind: "paper" as const,
            paper: encodePaperBackup(paperKey),
          }
        : await walletSecondaryForWrap({
            address: session.address,
            signMessage: (message) => signMessageAsync({ message }),
          });
      const envelope = await wrapSeaPair({
        pair: existing.seaPair,
        address: session.address,
        rpId: prf.rpId,
        credentialId: prf.credentialId,
        prfSalt: prf.prfSalt,
        prfOutput: prf.prfOutput,
        secondaryKey: secondary.secondaryKey,
        secondarySalt: "secondarySalt" in secondary ? secondary.secondarySalt : undefined,
        secondaryKind: secondary.secondaryKind,
      });
      const wrapped = await persistWrappedMeshKey({
        address: session.address,
        envelope,
      });
      rememberUnlockedMeshPair(session.address, existing.seaPair);
      setMeshKind("wrapped");
      setMeshLine("Saved");
      setUnlocked(true);
      if ("paper" in secondary) setPaperReveal(secondary.paper);
      if (!isWrappedMeshKeyRecord(wrapped) || "seaPair" in wrapped) {
        throw new Error("Plaintext seaPair must not remain after wrap.");
      }
    } catch (error) {
      setUnlocked(false);
      setPaperReveal(null);
      if (error instanceof PrfUnavailableError) {
        setMessage(WRAP_UNAVAILABLE_COPY);
        return;
      }
      setMessage(error instanceof Error ? error.message : "Save failed.");
    } finally {
      paperKey?.fill(0);
      setBusy(false);
    }
  }

  async function onUnlockMeshKey() {
    if (!session) return;
    setBusy(true);
    setMessage(null);
    try {
      const existing = await getMeshKey(session.address);
      if (!existing || !isWrappedMeshKeyRecord(existing)) {
        throw new Error("Nothing to unlock.");
      }
      let pair;
      try {
        const prfOutput = await evaluatePrf({
          rpId: existing.wrap.rpId,
          credentialId: base64UrlToBytes(existing.wrap.credentialId),
          prfSalt: base64UrlToBytes(existing.wrap.prfSalt),
        });
        pair = await readLocalMeshPair({ record: existing, prfOutput });
      } catch (prfError) {
        if (!isConnected || !existing.wrap.secondarySalt) {
          throw prfError;
        }
        const statement = buildSecondaryWrapStatement({
          domain: window.location.host,
          uri: window.location.origin,
          address: session.address,
          secondarySalt: base64UrlToBytes(existing.wrap.secondarySalt),
        });
        const secondarySignature = await signMessageAsync({ message: statement });
        pair = await readLocalMeshPair({
          record: existing,
          secondaryKey: secondaryIkmFromWalletSignature(secondarySignature),
        });
      }
      rememberUnlockedMeshPair(session.address, pair);
      setUnlocked(true);
      setMeshLine("Unlocked");
    } catch (error) {
      setUnlocked(false);
      if (error instanceof PrfUnavailableError) {
        setMessage(WRAP_UNAVAILABLE_COPY);
        return;
      }
      setMessage(error instanceof Error ? error.message : "Unlock failed.");
    } finally {
      setBusy(false);
    }
  }

  async function onUnlockWithPaper() {
    if (!session) return;
    setBusy(true);
    setMessage(null);
    let secondaryKey: Uint8Array | null = null;
    try {
      const existing = await getMeshKey(session.address);
      if (!existing || !isWrappedMeshKeyRecord(existing)) {
        throw new Error("Nothing to unlock.");
      }
      try {
        secondaryKey = decodePaperBackup(paperPaste);
      } catch (error) {
        setUnlocked(false);
        setMessage(quietPaperBackupError(error));
        return;
      }
      const pair = await readLocalMeshPair({ record: existing, secondaryKey });
      rememberUnlockedMeshPair(session.address, pair);
      setPaperPaste("");
      setUnlocked(true);
      setMeshLine("Unlocked");
    } catch (error) {
      setUnlocked(false);
      setMessage(quietPaperBackupError(error));
    } finally {
      secondaryKey?.fill(0);
      setBusy(false);
    }
  }

  async function onExportOperatorBinding() {
    const wallet = session?.address;
    const pair = wallet ? readUnlockedMeshPair(wallet) : null;
    if (!wallet || !pair || address !== wallet) {
      setMessage("Connect the declared wallet and unlock your existing SEA identity first.");
      return;
    }
    const domain = operatorBindingDomain(window.location.origin);
    if (!domain) return;
    if (!window.confirm(`Sign a public account binding for ${domain} with your connected wallet and unlocked SEA identity? The download contains public keys and signatures.`)) return;
    const revision = readUnlockedMeshRevision();
    const selectedSession = session;
    const current = () => bindingContext.current.session === selectedSession &&
      bindingContext.current.address === wallet && readUnlockedMeshRevision() === revision && readUnlockedMeshPair(wallet) === pair;
    setBusy(true); setMessage(null);
    try {
      const result = await exportOperatorBinding({address: wallet, origin: window.location.origin, pair, current,
        signWallet: message => signMessageAsync({message}), timestamp: Math.floor(Date.now()/1000)});
      if (!current()) throw Error();
      const url = URL.createObjectURL(new Blob([result], {type:"application/json"}));
      try {
        const link = document.createElement("a"); link.href=url;
        link.download=domain === "s3r.ch" ? "s3r.ch-operator-binding.json" : "s3rch-operator-binding.json"; link.click();
      } finally { setTimeout(() => URL.revokeObjectURL(url),1000); }
      setMessage("Public operator binding downloaded. Installation and activation remain off.");
    } catch {
      setMessage("Operator binding was not exported. Unlock the existing identity and retry.");
    } finally { setBusy(false); }
  }

  async function onExportOwnerEvidence() {
    const wallet = session?.address;
    if (!wallet) return;
    setBusy(true);
    setMessage(null);
    try {
      const record = await getMeshKey(wallet);
      const evidence = await exportOwnerLinkEvidence(record, wallet, window.location.origin);
      const current = await getMeshKey(wallet);
      if (evidenceSession.current !== wallet || !current || !record ||
          current.seaPub !== record.seaPub || current.signedPayload !== record.signedPayload ||
          current.walletSignature !== record.walletSignature) throw new Error();
      const url = URL.createObjectURL(new Blob([evidence], {type: "application/json"}));
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "s3rch-wallet-link-evidence.json";
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setMessage("Wallet-link evidence downloaded. Keep it private; it does not grant access.");
    } catch {
      setMessage("Existing wallet link could not be verified. No evidence exported.");
    } finally {
      setBusy(false);
    }
  }

  async function onExportPaperBackup() {
    if (!session) return;
    if (prfAvailable === false) {
      setMessage(WRAP_UNAVAILABLE_COPY);
      return;
    }
    setBusy(true);
    setMessage(null);
    setPaperReveal(null);
    const paperKey = randomPaperSecondaryKey();
    try {
      const existing = await getMeshKey(session.address);
      if (!existing || !isWrappedMeshKeyRecord(existing)) {
        throw new Error("Nothing to export.");
      }
      const prfOutput = await evaluatePrf({
        rpId: existing.wrap.rpId,
        credentialId: base64UrlToBytes(existing.wrap.credentialId),
        prfSalt: base64UrlToBytes(existing.wrap.prfSalt),
      });
      const pair = await readLocalMeshPair({ record: existing, prfOutput });
      rememberUnlockedMeshPair(session.address, pair);
      const paper = encodePaperBackup(paperKey);
      const envelope = await wrapSeaPair({
        pair,
        address: session.address,
        rpId: existing.wrap.rpId,
        credentialId: base64UrlToBytes(existing.wrap.credentialId),
        prfSalt: base64UrlToBytes(existing.wrap.prfSalt),
        prfOutput,
        secondaryKey: paperKey,
        secondaryKind: "paper",
      });
      const wrapped = await persistRewrappedMeshKey({
        address: session.address,
        envelope,
      });
      if (!isWrappedMeshKeyRecord(wrapped) || "seaPair" in wrapped) {
        throw new Error("Plaintext seaPair must not remain after wrap.");
      }
      setMeshKind("wrapped");
      setMeshLine("Saved");
      setUnlocked(true);
      setPaperPaste("");
      setPaperReveal(paper);
    } catch (error) {
      setPaperReveal(null);
      if (error instanceof PrfUnavailableError) {
        setMessage(WRAP_UNAVAILABLE_COPY);
        return;
      }
      if (error instanceof Error && /Could not unwrap/.test(error.message)) {
        setMessage("Could not export backup.");
        return;
      }
      setMessage(error instanceof Error ? error.message : "Export failed.");
    } finally {
      paperKey.fill(0);
      setBusy(false);
    }
  }

  async function onCopyPaperReveal() {
    if (!paperReveal) return;
    try {
      await navigator.clipboard.writeText(paperReveal);
      setMessage("Copied. Keep it offline.");
    } catch {
      setMessage("Copy failed. Select the string and copy it yourself.");
    }
  }

  async function onSignOut() {
    setBusy(true);
    setMessage(null);
    try {
      signOut();
      forgetUnlockedMeshPair();
      identitySessionChanged();
      setMeshLine(null);
      setMeshKind(null);
      setUnlocked(false);
      setWrapWithPaper(false);
      setPaperPaste("");
      setPaperReveal(null);
      setEnsClaim(null);
      setEnsCachedFor(null);
      setUnstoppableClaim(null);
      setUnstoppableCachedFor(null);
      setIndicators(emptyIndicators());
      setIndicatorsCachedFor(null);
      disconnect();
      // Device mesh key stays in IndexedDB. Do not delete it on sign-out.
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Sign-out failed.");
    } finally {
      setBusy(false);
    }
  }

  const showWrap =
    Boolean(session) && meshKind === "plaintext" && prfAvailable !== false;
  const showPrfMissing =
    Boolean(session) && meshKind === "plaintext" && prfAvailable === false;
  const showUnlock = Boolean(session) && meshKind === "wrapped" && !unlocked;
  const showPaperUnlock = Boolean(session) && meshKind === "wrapped" && !unlocked;
  const showExportPaper =
    Boolean(session) && meshKind === "wrapped" && prfAvailable !== false;

  return (
    <div className={`mt-10 ${panel}`}>
      {!session && enrollmentMessage() && <p role="alert">{enrollmentMessage()}</p>}
      <h2 className="text-lg font-semibold text-ink">
        {sessionLoading ? "Sign in to s3r.ch" : session ? "Your session" : "Sign in to s3r.ch"}
      </h2>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {sessionLoading ? (
          <p role="status" className="text-sm text-ink-muted">Checking authorization…</p>
        ) : session ? (
          <>
            <p className="text-sm font-medium text-ink">
              {session.address ? truncateAddress(session.address) : truncateAddress(session.principal)}
            </p>
            {String(sessionSigningKey(session)) !== String(sessionPrincipal(session)) ? (
              <p className="basis-full text-xs text-ink-muted">
                Principal {truncateAddress(sessionPrincipal(session))}
              </p>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => void onSignOut()}
              className={btnPrimary}
            >
              Sign out
            </button>
            {session.address === "0x4C8d36f87287e75D3D84F1aeD72655ecCbC7A1A7" && (
              <button type="button" disabled={busy} onClick={() => void onExportOperatorBinding()} className={btnSecondary}>
                Sign and export operator binding
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void onExportOwnerEvidence()} className={btnSecondary}>
              Export wallet-link evidence
            </button>
            {!isConnected && connectors.map(connector => (
              <button type="button" className={btnSecondary} key={connector.uid}
                disabled={busy || connecting} onClick={async () => {
                  setMessage(null);
                  try {
                    await connect({ connector });
                  } catch {
                    setMessage("Could not connect the wallet.");
                  }
                }}>
                Connect {connector.name} for local keys
              </button>
            ))}
            {showWrap ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onWrapWithPasskey()}
                className={btnSecondary}
              >
                Save with passkey
              </button>
            ) : null}
            {showUnlock ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onUnlockMeshKey()}
                className={btnSecondary}
              >
                Unlock
              </button>
            ) : null}
            {showExportPaper ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onExportPaperBackup()}
                className={btnSecondary}
              >
                Backup
              </button>
            ) : null}
          </>
        ) : (
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => {
            setBusy(true);
            void startLogin().catch(() => {
              setMessage("Sign-in is unavailable.");
              setBusy(false);
            });
          }}>Sign in with your account</button>
        )}
      </div>
      {showWrap ? (
        <label className="mt-3 flex items-center gap-2 text-xs text-ink-muted">
          <input
            type="checkbox"
            checked={wrapWithPaper}
            disabled={busy}
            onChange={(event) => setWrapWithPaper(event.target.checked)}
          />
          also show a backup
        </label>
      ) : null}
      {showPaperUnlock ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={paperPaste}
            onChange={(event) => setPaperPaste(event.target.value)}
            placeholder="s3rch-wrap-v1:…"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            className={`min-w-[16rem] flex-1 ${fieldMono}`}
          />
          <button
            type="button"
            disabled={busy || !paperPaste.trim()}
            onClick={() => void onUnlockWithPaper()}
            className={btnSecondary}
          >
            Unlock backup
          </button>
        </div>
      ) : null}
      {paperReveal ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            type="text"
            readOnly
            value={paperReveal}
            className={`min-w-[16rem] flex-1 ${fieldMono}`}
          />
          <button
            type="button"
            onClick={() => void onCopyPaperReveal()}
            className={btnSecondary}
          >
            Copy
          </button>
          <p className="basis-full text-xs text-ink-muted">
            Keep this. It will not be shown again.
          </p>
        </div>
      ) : null}
      {meshLine ? <p className="mt-3 text-xs text-ink-muted">{meshLine}</p> : null}
      {session ? (
        <>
          <UserNodeControls
            address={sessionPrincipal(session)}
            overlay={mineUser.overlay}
            ready={mineUser.ready}
          />
          <SeeGrantControls
            address={sessionPrincipal(session)}
            overlay={mineUser.overlay}
          />
        </>
      ) : null}
      {showPrfMissing ? (
        <p className="mt-3 text-xs text-ink-muted">{WRAP_UNAVAILABLE_COPY}</p>
      ) : null}
      {message ? <p role="status" className="mt-4 text-sm text-ink-muted">{message}</p> : null}
    </div>
  );
}

async function walletSecondaryForWrap(input: {
  address: string;
  signMessage: (message: string) => Promise<string>;
}): Promise<{
  secondaryKey: Uint8Array;
  secondarySalt: Uint8Array;
  secondaryKind: "wallet";
}> {
  const secondarySalt = crypto.getRandomValues(new Uint8Array(32));
  const statement = buildSecondaryWrapStatement({
    domain: window.location.host,
    uri: window.location.origin,
    address: input.address,
    secondarySalt,
  });
  const secondarySignature = await input.signMessage(statement);
  return {
    secondaryKey: secondaryIkmFromWalletSignature(secondarySignature),
    secondarySalt,
    secondaryKind: "wallet",
  };
}

function applyMeshRecord(
  record: MeshKeyRecord | null,
  setMeshKind: (kind: "plaintext" | "wrapped" | null) => void,
  setMeshLine: (line: string | null) => void,
  createdLine?: string,
) {
  if (!record) {
    setMeshKind(null);
    return;
  }
  if (isWrappedMeshKeyRecord(record)) {
    setMeshKind("wrapped");
    setMeshLine(createdLine ?? "Saved");
    return;
  }
  setMeshKind("plaintext");
  setMeshLine(createdLine ?? "Ready");
}

async function fetchUnstoppableHeldClaim(address: string) {
  const { resolveUnstoppableHeldClaim, createPolygonUnstoppableClient } = await import("@/lib/identity/unstoppable");
  return resolveUnstoppableHeldClaim({ address, client: createPolygonUnstoppableClient() });
}

async function fetchEnsHeldClaim(address: string) {
  const { resolveEnsHeldClaim, createMainnetEnsClient } = await import("@/lib/identity/ens");
  return resolveEnsHeldClaim({ address, client: createMainnetEnsClient() });
}

async function fetchPublicIndicators(address: string) {
  const { resolvePublicIndicators, createIndicatorClients } = await import("@/lib/identity/indicators");
  return resolvePublicIndicators({ address, clients: createIndicatorClients() });
}

function truncateAddress(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function hasInjectedProvider(): boolean {
  const ethereum = (globalThis as { ethereum?: unknown }).ethereum;
  return Boolean(ethereum);
}

async function readInjectedChainId(): Promise<number | null> {
  const ethereum = (
    globalThis as {
      ethereum?: { request?: (args: { method: string }) => Promise<string> };
    }
  ).ethereum;
  if (!ethereum?.request) return null;
  try {
    return Number(await ethereum.request({ method: "eth_chainId" }));
  } catch {
    return null;
  }
}
