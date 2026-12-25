"use client";

import { useEffect, useRef, useState } from "react";
import type { Identity, Scope } from "sea-device-link";
import type { KeyringMaterial } from "sociacl-ids/keyring";
import { DirectDeviceTransfer } from "./DirectDeviceTransfer";
import { identitySessionChanged } from "./useIdentitySession";
import { activateDeviceKeyring } from "@/lib/identity/device-activation";
import { exportDeviceSource } from "@/lib/identity/device-source";
import { readFreshTestKeyring } from "@/lib/identity/fresh-test-keyring";
import { createDeviceStorage, deviceRecords, prepareDeviceProtection, same, unlockDeviceRecord, type DeviceRecord } from "@/lib/identity/device-storage";
import { currentSession } from "@/lib/identity/browser-login";
import { authorizeReceivingWallet, createWalletTransferAuthority } from "@/lib/identity/device-wallet-authority-client";
import { openRestoredKeyring, restoredKeyringRecords } from "@/lib/identity/restored-keyring-storage";
import { createSeaSessionClient } from "@/lib/identity/sea-session-client";
import { readSingleUnlockedIdentity, readUnlockedMeshRevision, rememberUnlockedMeshPair } from "@/lib/identity/unlocked-mesh";

function createTransfer(scope: Scope, onWalletChange: () => void, refresh: () => void) {
  const wallet = createWalletTransferAuthority(scope, onWalletChange);
  const controller = new AbortController();
  let protection: Awaited<ReturnType<typeof prepareDeviceProtection>> | undefined;
  const storage = createDeviceStorage({ protection: () => protection, current: wallet.current });
  return {
    wallet,
    storage: { lookup: storage.lookup, async commit(value: Parameters<typeof storage.commit>[0]) {
      await storage.commit(value);
      refresh();
    } },
    async prepareProtection(signal: AbortSignal) {
      const active = AbortSignal.any([controller.signal, signal]);
      const held = await prepareDeviceProtection(new URL(scope.destinationOrigin).hostname);
      active.throwIfAborted();
      protection = held;
    },
    reset() { protection = undefined; wallet.reset(); },
    async signIn(record: DeviceRecord) {
      if (!same(record.binding.scope, scope)) throw Error("Foreign identity");
      const signal = controller.signal;
      await authorizeReceivingWallet(wallet, record.binding, signal);
      const opened = await unlockDeviceRecord(record);
      try {
        signal.throwIfAborted();
        const state = await wallet.authority.keyringState(record.binding.identity);
        return await activateDeviceKeyring(opened.keyring, record.binding.identity, state, {
          current: wallet.current,
          signIn: pair => Promise.resolve(currentSession()?.currentKey === pair.pub),
          remember: pair => rememberUnlockedMeshPair(record.address, pair),
        });
      } finally { opened.keyring.fill(0); }
    },
    close() { controller.abort(); protection = undefined; wallet.close(); },
  };
}

export function WalletDeviceTransfer({ scope }: { scope: Scope }) {
  const [role, setRole] = useState<"sender" | "receiver">("receiver");
  const [generation, setGeneration] = useState(0);
  const [client, setClient] = useState<ReturnType<typeof createTransfer>>();
  const [records, setRecords] = useState<DeviceRecord[]>([]);
  const [acknowledgement, setAcknowledgement] = useState("");
  const [status, setStatus] = useState("");
  const file = useRef<File | null>(null);

  useEffect(() => {
    let live = true;
    const refresh = () => {
      void deviceRecords().then(rows => {
        if (live) setRecords(rows.filter(row => same(row.binding.scope, scope)));
      }, () => { if (live) setStatus("Local identity storage is unavailable."); });
    };
    const next = createTransfer(scope, () => setGeneration(value => value + 1), refresh);
    setClient(next);
    refresh();
    return () => { live = false; next.close(); };
  }, [scope, role, generation]);

  const adapters = client ? {
    scope,
    authority: client.wallet.authority,
    storage: client.storage,
    prepareProtection: client.prepareProtection,
    async authorizeReceiver(binding: DeviceRecord["binding"], signal: AbortSignal) {
      return JSON.stringify(await authorizeReceivingWallet(client.wallet, binding, signal));
    },
    verifyReceiver: client.wallet.verifyReceiver,
    reset: client.reset,
    async unlock(signal: AbortSignal, request: { session: string }) {
      const selected = readSingleUnlockedIdentity();
      const fresh = selected && readFreshTestKeyring(selected.pair, scope.sourceOrigin);
      if (file.current || fresh) {
        if (!selected || (file.current && file.current.size > 524288)) throw Error("Complete source identity required");
        const material = file.current ? JSON.parse(await file.current.text()) as KeyringMaterial : fresh!;
        const identity: Identity = { principal: material.principal, pub: material.pub, epub: material.epub, rotationSeq: material.rotationSeq };
        await client.wallet.authorize("sender", request.session, identity, signal);
        return await exportDeviceSource(material, selected.pair, { current: () =>
          !signal.aborted && client.wallet.current() && readUnlockedMeshRevision() === selected.revision,
          keyringState: identity => client.wallet.authority.keyringState(identity),
        });
      }
      const restored = await restoredKeyringRecords();
      if (restored.length === 1 && same(restored[0].scope, scope)) {
        const { identity } = restored[0];
        await client.wallet.authorize("sender", request.session, identity, signal);
        return { identity, keyring: await openRestoredKeyring(restored[0]) };
      }
      const saved = await deviceRecords();
      if (saved.length !== 1 || !same(saved[0].binding.scope, scope)) throw Error("Complete source identity required");
      const { identity } = saved[0].binding;
      await client.wallet.authorize("sender", request.session, identity, signal);
      return { identity, keyring: (await unlockDeviceRecord(saved[0])).keyring };
    },
  } : undefined;

  return <div className="space-y-4 py-4">
    <p>Use the externally owned wallet linked to your SEA identity on both devices.</p>
    <button disabled={role === "receiver"} onClick={() => setRole("receiver")}>Receive existing identity</button>{" "}
    <button disabled={role === "sender"} onClick={() => setRole("sender")}>Send from this device</button>
    {role === "sender" && <label className="block">Load complete local keyring JSON export
      <input type="file" onChange={event => { file.current = event.target.files?.[0] ?? null; }} />
    </label>}
    {adapters && <DirectDeviceTransfer key={role + generation} role={role} adapters={adapters} />}
    {records.map(record => <section key={record.address}>
      <h2>Saved identity</h2><p className="break-all">{record.principal}</p>
      <button onClick={() => setAcknowledgement(JSON.stringify(record.completion))}>Show saved acknowledgement</button>{" "}
      <button onClick={() => {
        if (!client) return;
        void client.signIn(record).then(ok => {
          if (ok) identitySessionChanged();
          setStatus(ok ? "Signed in with the saved identity." : "Sign-in unavailable. The protected identity is saved.");
        }, () => setStatus("Sign-in unavailable. The protected identity is saved."));
      }}>Unlock saved identity and sign in</button>
    </section>)}
    {acknowledgement && <label className="block">Saved transfer acknowledgement<textarea value={acknowledgement} readOnly /></label>}
    {status && <p role="status">{status}</p>}
  </div>;
}
