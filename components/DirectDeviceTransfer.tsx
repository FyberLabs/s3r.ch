"use client";

import { useEffect, useRef, useState } from "react";
import { decodeRequest, encodeRequest, Receiver, Sender, type Binding, type Request } from "sea-device-link";
import { drawPairingQr, scanPairingQr } from "sea-device-link-ui";
import type { Adapters } from "sea-device-link-ui";
import {
  bindDirectOffer, finishDirectTransfer, openDirectTransfer, sealDirectTransfer,
} from "@/lib/identity/direct-device-transfer";

type Role = "sender" | "receiver";
type Stage = "start" | "offer" | "compare" | "transfer" | "acknowledge" | "complete";
type Pairing = {
  sender?: Sender;
  receiver?: Receiver;
  abort: AbortController;
};
type DirectAdapters = Pick<Adapters, "scope" | "authority" | "storage" | "prepareProtection"> & {
  unlock(signal: AbortSignal, request: Request): ReturnType<Adapters["unlock"]>;
  authorizeReceiver?(binding: Binding, signal: AbortSignal): Promise<string>;
  verifyReceiver?(binding: Binding, text: string, signal: AbortSignal): Promise<void>;
  reset?(): void;
};

function cancel(pairing: Pairing) {
  pairing.abort.abort();
  pairing.sender?.cancel();
  pairing.receiver?.cancel();
}

export function DirectDeviceTransfer({ role, adapters }: {
  role: Role;
  adapters: DirectAdapters;
}) {
  const [stage, setStage] = useState<Stage>("start");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [invitation, setInvitation] = useState("");
  const [qrReady, setQrReady] = useState(false);
  const [comparison, setComparison] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pairing = useRef<Pairing>({ abort: new AbortController() });
  const camera = useRef<HTMLVideoElement>(null);
  const qr = useRef<HTMLCanvasElement>(null);
  const sending = role === "sender";

  useEffect(() => {
    pairing.current = { abort: new AbortController() };
    return () => cancel(pairing.current);
  }, []);
  useEffect(() => {
    if (invitation && qr.current) {
      let active = true;
      void drawPairingQr(qr.current, invitation).then(() => {
        if (active) setQrReady(true);
      }, () => {
        if (active) setError("Use the invitation text if the QR code is unavailable.");
      });
      return () => { active = false; };
    }
  }, [invitation]);

  function reset() {
    cancel(pairing.current);
    adapters.reset?.();
    pairing.current = { abort: new AbortController() };
    setStage("start");
    setInput("");
    setOutput("");
    setInvitation("");
    setQrReady(false);
    setComparison("");
    setError("");
    setBusy(false);
  }

  async function work(action: (live: Pairing) => Promise<void>) {
    const live = pairing.current;
    setBusy(true);
    setError("");
    try {
      await action(live);
    } catch {
      if (!live.abort.signal.aborted) setError("Could not complete this step. Check the message or start a new transfer.");
    } finally {
      if (!live.abort.signal.aborted) setBusy(false);
    }
  }

  async function startReceiver(live: Pairing) {
    await adapters.prepareProtection(live.abort.signal);
    live.abort.signal.throwIfAborted();
    const receiver = await Receiver.create(adapters.scope);
    if (live.abort.signal.aborted) {
      receiver.cancel();
      return;
    }
    live.receiver = receiver;
    setInvitation(encodeRequest(receiver.request));
    setStage("offer");
  }

  async function startSender(live: Pairing, requestText: string) {
    const request = decodeRequest(requestText);
    const unlocked = await adapters.unlock(live.abort.signal, request);
    try {
      live.abort.signal.throwIfAborted();
      const sender = await Sender.create({
        request, expectedScope: adapters.scope, ...unlocked, authority: adapters.authority,
      });
      if (live.abort.signal.aborted) {
        sender.cancel();
        return;
      }
      live.sender = sender;
      setInput("");
      setOutput(JSON.stringify(sender.offer));
      setComparison(sender.comparison);
      setStage("compare");
    } finally {
      unlocked.keyring.fill(0);
    }
  }

  async function acceptOffer(live: Pairing) {
    if (!live.receiver) throw Error();
    await bindDirectOffer(live.receiver, input);
    live.abort.signal.throwIfAborted();
    setInvitation("");
    setInput("");
    setComparison(live.receiver.comparison);
    setStage("compare");
  }

  async function confirm(live: Pairing) {
    const session = live.sender ?? live.receiver;
    if (!session) throw Error();
    if (session.state !== "confirmed") session.confirm(input.trim());
    let proof = "";
    if (live.receiver && adapters.authorizeReceiver) {
      proof = await adapters.authorizeReceiver(live.receiver.binding, live.abort.signal);
      live.abort.signal.throwIfAborted();
    }
    setInput("");
    setOutput(proof);
    setStage("transfer");
  }

  async function transfer(live: Pairing) {
    if (live.sender) {
      await adapters.verifyReceiver?.(live.sender.binding, input, live.abort.signal);
      const ciphertext = await sealDirectTransfer(live.sender);
      live.abort.signal.throwIfAborted();
      setInput("");
      setOutput(ciphertext);
    } else {
      if (!live.receiver) throw Error();
      const completion = await openDirectTransfer(live.receiver, input, adapters.authority, adapters.storage);
      live.abort.signal.throwIfAborted();
      setInput("");
      setOutput(completion);
    }
    setStage("acknowledge");
  }

  async function finish(live: Pairing) {
    if (!live.sender) throw Error();
    await finishDirectTransfer(live.sender, input);
    live.abort.signal.throwIfAborted();
    setInput("");
    setOutput("");
    setStage("complete");
  }

  return <section className="space-y-3">
    {stage === "start" && (sending ? <>
      <label className="block">Invitation from receiving device
        <textarea disabled={busy} value={input} onChange={event => setInput(event.target.value)} maxLength={8192} />
      </label>
      <button disabled={busy || !input} onClick={() => void work(live => startSender(live, input))}>Use invitation</button>{" "}
      <button disabled={busy} onClick={() => void work(async live => {
        if (!camera.current) throw Error();
        await startSender(live, await scanPairingQr(camera.current, live.abort.signal));
      })}>Scan invitation QR code</button>
      <video ref={camera} muted playsInline className={busy ? "max-w-xs" : "hidden"} />
    </> : <button disabled={busy} onClick={() => void work(startReceiver)}>Create transfer invitation</button>)}
    {stage === "offer" && <>
      <canvas ref={qr} hidden={!qrReady} role="img" aria-label="Pairing QR for the source device" />
      <label className="block">Invitation for sending device<textarea readOnly value={invitation} /></label>
      <label className="block">Offer from sending device
        <textarea disabled={busy} value={input} onChange={event => setInput(event.target.value)} maxLength={8192} />
      </label>
      <button disabled={busy || !input} onClick={() => void work(acceptOffer)}>Read transfer offer</button>
    </>}
    {stage === "compare" && <>
      {sending && <label className="block">Offer for receiving device<textarea readOnly value={output} /></label>}
      <p>Compare every group on both devices. Enter the comparison shown on the other device.</p>
      <output className="break-all" aria-label="Transfer comparison">{comparison}</output>
      <label className="block">Comparison from other device
        <input disabled={busy} value={input} onChange={event => setInput(event.target.value)} maxLength={71} />
      </label>
      <button disabled={busy || !input} onClick={() => void work(confirm)}>Confirm comparison</button>
    </>}
    {stage === "transfer" && <>
      {sending && adapters.verifyReceiver && <label className="block">Wallet authorization from receiving device
        <textarea disabled={busy} value={input} onChange={event => setInput(event.target.value)} maxLength={35000} />
      </label>}
      {!sending && output && <label className="block">Wallet authorization for sending device<textarea readOnly value={output} /></label>}
      {!sending && <label className="block">Encrypted transfer from sending device
        <textarea disabled={busy} value={input} onChange={event => setInput(event.target.value)} maxLength={710000} />
      </label>}
      <button disabled={busy || ((!sending || !!adapters.verifyReceiver) && !input)} onClick={() => void work(transfer)}>
        {sending ? "Encrypt transfer" : "Import protected identity"}
      </button>
    </>}
    {stage === "acknowledge" && (sending ? <>
      <label className="block">Encrypted transfer for receiving device<textarea readOnly value={output} /></label>
      <label className="block">Acknowledgement from receiving device
        <textarea disabled={busy} value={input} onChange={event => setInput(event.target.value)} maxLength={256} />
      </label>
      <button disabled={busy || !input} onClick={() => void work(finish)}>Verify acknowledgement</button>
    </> : <label className="block">Identity saved. Give this acknowledgement to the sending device.
      <textarea readOnly value={output} />
    </label>)}
    {stage === "complete" && <p role="status">The receiving device acknowledged the transfer.</p>}
    <button onClick={reset}>{stage === "start" ? "Clear transfer" : "Start a new transfer"}</button>
    {error && <p role="alert">{error}</p>}
  </section>;
}
