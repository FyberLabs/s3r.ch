import { pendingCapture, restoreCapture } from "@/lib/capture-grant";
import { useEffect, useState } from "react";
import { currentSession } from "@/lib/identity/browser-login";
import { testIntegrations, type Destination } from "@/lib/static-integrations";

const names = { farcaster: "Farcaster", atproto: "Bluesky (AT Protocol)", nostr: "Nostr" };
const destinations: Destination[] = ["farcaster", "atproto", "nostr"];

export function SocialCapture({ principal }: { principal: string }) {
  const [destination, select] = useState<Destination>("farcaster");
  return <section className="my-4 border-t border-rule pt-3">
    <h3 className="font-semibold">Simulate a social post</h3>
    <p className="my-2 text-ink-muted">Use sample text only. Nothing leaves the TEST service for a social network.</p>
    <label>Destination{" "}
      <select value={destination} onChange={event => select(event.target.value as Destination)}>
        {destinations.map(value => <option value={value} key={value}>{names[value]}</option>)}
      </select>
    </label>
    <DestinationControls key={principal + destination} principal={principal} destination={destination} />
  </section>;
}

function DestinationControls({ destination, principal }: { destination: Destination; principal: string }) {
  const key = "s3rch.fixture." + principal + "." + destination;
  const [grant, setGrant] = useState(() => {
    try {
      return restoreCapture(sessionStorage.getItem(key), Date.now() / 1000);
    } catch { return null; }
  });
  useEffect(() => {
    if (!grant) return;
    const timer = setTimeout(() => {
      setGrant(null);
      setStatus("Permission expired.");
    }, Math.max(0, grant.expires * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [grant]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const api = testIntegrations();
  function check() {
    if (currentSession()?.principal !== principal) throw Error("Session changed");
  }
  async function run(action: "consent" | "post" | "revoke") {
    setBusy(true);
    setStatus("");
    try {
      check();
      const result = await api.account(destination);
      check();
      if (result.captureOnly !== true || typeof result.account !== "string") throw Error("Fixture unavailable");
      const pending = action === "consent" ? pendingCapture(grant, Math.floor(Date.now() / 1000)) : grant;
      const id = pending?.id;
      if (!id || !pending) throw Error("Consent required");
      const binding = { destination, account: result.account, grant: id };
      if (action === "consent") {
        // Keep the revocation handle even if the request times out after commit.
        const saved = pending;
        sessionStorage.setItem(key, JSON.stringify(saved));
        setGrant(saved);
        const consent = await api.consent(binding, saved.expires);
        if (consent.grant !== id) throw Error("Consent unconfirmed");
        check();
        const confirmed = { ...saved, confirmed: true };
        if (saved.expires <= Date.now() / 1000 || JSON.parse(sessionStorage.getItem(key) ?? "null")?.id !== id) {
          throw Error("Permission changed");
        }
        sessionStorage.setItem(key, JSON.stringify(confirmed));
        setGrant(confirmed);
        setStatus("Simulation allowed until " + new Date(saved.expires * 1000).toLocaleTimeString());
      } else if (action === "revoke") {
        if ((await api.revoke(binding)).ok !== true) throw Error("Removal unconfirmed");
        if (JSON.parse(sessionStorage.getItem(key) ?? "null")?.id === id) sessionStorage.removeItem(key);
        setGrant(null);
        setStatus("Permission removed.");
      } else {
        if (!pending.confirmed || pending.expires <= Date.now() / 1000) throw Error("Permission required");
        if ((await api.post(binding, text.trim())).captured !== true) throw Error("Capture unconfirmed");
        setText("");
        setStatus("Sample captured. Nothing was published.");
      }
    } catch {
      setStatus("Could not confirm this request. Check your sign-in and TEST permission.");
    } finally {
      setBusy(false);
    }
  }
  return <fieldset disabled={busy} className="mt-3 space-y-2">
    <textarea className="block w-full border border-rule p-2" aria-label="Sample social post"
      value={text} onChange={event => setText(event.target.value)} maxLength={300} />
    <div className="flex flex-wrap gap-4">
      {!grant?.confirmed && <button type="button" onClick={() => run("consent")}>{grant ? "Retry" : "Allow"} {names[destination]} simulation</button>}
      {grant && <>
        {grant.confirmed && <button type="button" disabled={!text.trim() || new TextEncoder().encode(text.trim()).length > 320}
          onClick={() => run("post")}>Capture sample</button>}
        <button type="button" onClick={() => run("revoke")}>Revoke permission</button>
      </>}
    </div>
    <p role="status">{status}</p>
  </fieldset>;
}
