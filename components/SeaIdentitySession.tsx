"use client";

import { identitySessionChanged } from "./useIdentitySession";
import { useEffect, useRef, useState } from "react";
import { createSeaSessionClient } from "@/lib/identity/sea-session-client";
import { createSeaIdentityActivation } from "@/lib/identity/sea-identity-activation";
import { readSingleUnlockedIdentity, readUnlockedMeshPair, subscribeUnlockedMeshPair } from "@/lib/identity/unlocked-mesh";
import { parseTestSignupScope, signTestSeaSignup, TEST_SIGNUP_ORIGIN, TEST_SIGNUP_ROUTE } from "@/lib/identity/test-sea-signup";
import { readBoundedIdentityJson } from "@/lib/identity/bounded-json";
import { parseSiteSeaSessionStatus, type SiteSeaSessionStatus } from "@/lib/identity/site-sea-session-status";
import { rememberFreshTestKeyring } from "@/lib/identity/fresh-test-keyring";

export function SeaIdentitySession() {
  const [status, setStatus] = useState<SiteSeaSessionStatus | null>(null), [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const generation = useRef(0);
  const client = useRef<ReturnType<typeof createSeaSessionClient> | null>(null);
  const activation = useRef<ReturnType<typeof createSeaIdentityActivation> | null>(null);
  const signupGenesis = useRef<{ principal: string; wallet: string; issuedAt: number } | null>(null);
  const selected = readSingleUnlockedIdentity();

  useEffect(() => {
    if (window.location.protocol !== "https:") return;
    const current = createSeaSessionClient({ base: "/api/identity/sea", origin: window.location.origin });
    client.current = current;
    activation.current = createSeaIdentityActivation({ current: readSingleUnlockedIdentity, client: current });
    const changed = () => setRevision(value => value + 1);
    const off = subscribeUnlockedMeshPair(changed);
    window.addEventListener("s3rch-session-changed", changed);
    return () => { generation.current++; off(); window.removeEventListener("s3rch-session-changed", changed); client.current = null; activation.current = null; };
  }, []);

  useEffect(() => {
    const attempt = ++generation.current, abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]);
    let expiry: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const response = await fetch("/api/identity/sea/session", { cache: "no-store", credentials: "same-origin", redirect: "error", signal });
        if (!response.ok) throw Error();
        const value = parseSiteSeaSessionStatus(await readBoundedIdentityJson(response, 4096, signal), Date.now());
        if (attempt !== generation.current) return;
        if (!value) throw Error();
        setStatus(value);
        if (value.expiresAt !== null) expiry = setTimeout(() => setRevision(number => number + 1), Math.max(0, value.expiresAt! - Date.now()));
      } catch {
        if (attempt === generation.current && !abort.signal.aborted) {
          setStatus(null);
          // Retry status only; never reuse a stale principal or initiate a proof.
          expiry = setTimeout(() => setRevision(number => number + 1), 5_000);
        }
      }
    })();
    return () => { abort.abort(); if (expiry) clearTimeout(expiry); };
  }, [revision]);

  async function activate() {
    if (!activation.current || busy || !selected) return;
    setBusy(true); setMessage("");
    try {
      const result = await activation.current.activate(AbortSignal.timeout(10_000), { currentKey: selected.pair.pub, revision: selected.revision });
      setMessage(result === "ready" ? "Identity session ready." : result === "changed" ? "Your saved identity changed. Retry with the identity you want to use." :
        result === "locked" ? "Unlock one saved identity to continue." : "Identity sign-in is unavailable. Try again.");
      if (result === "ready" || result === "changed") identitySessionChanged();
      setRevision(value => value + 1);
    } finally { setBusy(false); }
  }
  async function registerTestIdentity() {
    if (busy || !selected || window.location.origin !== TEST_SIGNUP_ORIGIN) return;
    setBusy(true); setMessage("");
    const signal = AbortSignal.timeout(10_000);
    const options = { credentials: "same-origin", mode: "same-origin", redirect: "error",
      cache: "no-store", signal } as const;
    try {
      const context = await fetch(TEST_SIGNUP_ROUTE, options);
      if (!context.ok) throw Error();
      const scope = parseTestSignupScope(await readBoundedIdentityJson(context, 1024, signal));
      if (!scope || readUnlockedMeshPair(scope.wallet)?.pub !== selected.pair.pub ||
          readSingleUnlockedIdentity()?.revision !== selected.revision) throw Error();
      const now = Math.floor(Date.now() / 1000);
      const prior = signupGenesis.current;
      const issuedAt = prior?.principal === selected.pair.pub && prior.wallet === scope.wallet ? prior.issuedAt : now;
      signupGenesis.current = { principal: selected.pair.pub, wallet: scope.wallet, issuedAt };
      const proof = signTestSeaSignup(selected.pair, scope, now, issuedAt);
      const response = await fetch(TEST_SIGNUP_ROUTE, { ...options, method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(proof) });
      if (!response.ok) throw Error();
      const registration = await readBoundedIdentityJson(response, 1024, signal);
      if (registration && typeof registration === "object" && "created" in registration &&
          registration.created === true && readSingleUnlockedIdentity()?.revision === selected.revision) {
        rememberFreshTestKeyring(selected.pair, window.location.origin);
      }
      setMessage("TEST identity registered. Use your saved identity to continue.");
    } catch {
      setMessage("TEST identity registration is unavailable. Try again.");
    } finally { setBusy(false); }
  }
  async function logout() {
    if (!client.current || busy) return;
    setBusy(true);
    try {
      const done = await client.current.logout(AbortSignal.timeout(10_000));
      setMessage(done ? "Identity session cleared." : "Could not clear the identity session. Retry sign-out.");
      if (done) { identitySessionChanged(); setRevision(value => value + 1); }
    } finally { setBusy(false); }
  }
  if (!status?.enabled) return null;
  return <div className="mt-3 space-y-2 text-sm" data-testid="sea-identity-session">
    {status.principal && <p>Identity <span className="font-mono">{status.principal.slice(0, 12)}…</span> is signed in.</p>}
    {selected && <p>Saved identity <span className="font-mono">{selected.pair.pub.slice(0, 12)}…</span></p>}
    <button type="button" disabled={busy || !selected} onClick={() => void activate()} className="underline disabled:opacity-50">
      {status.currentKey === selected?.pair.pub ? "Refresh identity session" : "Use saved identity"}
    </button>
    {selected && !status.principal && typeof window !== "undefined" && window.location.origin === TEST_SIGNUP_ORIGIN && (
      <button type="button" disabled={busy} onClick={() => void registerTestIdentity()} className="ml-2 underline disabled:opacity-50">
        Register TEST identity
      </button>
    )}
    {!selected && <p className="text-xs text-ink-muted">Unlock one saved identity to continue.</p>}
    {status.principal && <button type="button" disabled={busy} onClick={() => void logout()} className="ml-2 underline disabled:opacity-50">Sign out identity</button>}
    {message && <p role="status" className="text-xs text-ink-muted">{message}</p>}
  </div>;
}
