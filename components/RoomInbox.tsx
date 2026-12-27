import { SocialCapture } from "./SocialCapture";
import { useState } from "react";
import { onTestSite, testIntegrations } from "@/lib/static-integrations";
import { currentSession } from "@/lib/identity/browser-login";
import { useIdentitySession } from "./useIdentitySession";

export function RoomInbox({ room }: { room: string }) {
  const session = useIdentitySession();
  if (!session || !onTestSite()) return null;
  return <Controls key={JSON.stringify([room, session.principal])} room={room} principal={session.principal} />;
}

function Controls({ room, principal }: { room: string; principal: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const api = testIntegrations();
  function check() {
    if (currentSession()?.principal !== principal) throw Error("Session changed");
  }
  async function run(action: "subscribe" | "read" | "remove" | "fixture" | "attest") {
    setBusy(true);
    setStatus("");
    try {
      check();
      if (action === "attest") {
        const result = await api.sampleAttestation();
        check();
        setStatus(result === "observed" ? "Sample attestation observed." : "No sample attestation found.");
      } else if (action === "fixture") {
        const expires = await api.syntheticAccess();
        setStatus("Simulated access expires at " + expires.toLocaleTimeString());
      } else if (action === "subscribe") {
        await api.subscribe(room);
        setStatus("Subscribed to room updates.");
      } else {
        const { subscriptions } = await api.list(room);
        check();
        const id = subscriptions.find((row: { recipient: string }) => row.recipient === principal)?.subscription;
        if (!id) setStatus("No subscription for this room.");
        else if (action === "remove") {
          await api.remove(room, id);
          setStatus("Subscription removed.");
        } else {
          const { events } = await api.inbox(room, id);
          check();
          setStatus(events.length ? events.map((row: { event: { type: string } }) => row.event.type).join(", ")
            : "No recent updates.");
        }
      }
    } catch {
      setStatus("Could not confirm the TEST request.");
    } finally {
      setBusy(false);
    }
  }
  return <details className="mt-3 text-sm">
    <summary>Room updates and TEST fixtures</summary>
    <fieldset disabled={busy} className="flex flex-wrap gap-3 py-2">
      <button type="button" onClick={() => run("subscribe")}>Subscribe</button>
      <button type="button" onClick={() => run("read")}>Check updates</button>
      <button type="button" onClick={() => run("remove")}>Unsubscribe</button>
      <button type="button" onClick={() => run("fixture")}>Simulate access without payment</button>
      <button type="button" onClick={() => run("attest")}>Check sample attestation</button>
    </fieldset>
    <p role="status">{status}</p>
    <SocialCapture principal={principal} />
  </details>;
}
