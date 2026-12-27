import { currentSession, serviceRequest } from "./identity/browser-login";

const api = "https://api.test.hyperme.sh/api/v1/";
const rooms = "events/room-webhooks";
const social = "events/social";
const sandbox = "payments/v0";
const sample = { kind: "public_attestation", subject: "s3rch-test-sample" };

export type Destination = "farcaster" | "atproto" | "nostr";
type Consent = Readonly<{ destination: Destination; account: string; grant: string }>;
type Request = typeof serviceRequest;

export function onTestSite() {
  return typeof location !== "undefined" && location.origin === "https://test.s3r.ch";
}

export function testIntegrations(request: Request = serviceRequest) {
  async function send(path: string, action: string, body: object) {
    if (!onTestSite()) throw Error("TEST only");
    const response = await request(api + path, action, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error("Service unavailable");
    return response.json();
  }
  function binding({ destination, account, grant }: Consent) {
    return { destination, account, grant };
  }
  return {
    subscribe: (room: string) => send(rooms, "subscribe", { room }),
    list: (room: string) => send(rooms, "list", { room }),
    remove: (room: string, subscription: string) => send(rooms, "remove", { room, subscription }),
    inbox: (room: string, subscription: string, after = 0) =>
      send(rooms, "inbox", { room, subscription, after }),
    account: (destination: Destination) => send(social, "account", { destination }),
    consent: (grant: Consent, expires: number) => send(social, "consent", { ...binding(grant), expires }),
    revoke: (grant: Consent) => send(social, "revoke", binding(grant)),
    post: (grant: Consent, text: string) => send(social, "post", { ...binding(grant), text }),
    async sampleAttestation(): Promise<"observed" | "not_found"> {
      const row = await send("oracles/v0", "attest", sample);
      if (row?.kind !== sample.kind || row.subject !== sample.subject || row.upstream !== "mock" ||
          typeof row.observedAt !== "string" || !Number.isFinite(Date.parse(row.observedAt))) {
        throw Error("Unexpected observation");
      }
      if (row.ok === false && row.status === "not_found" && row.digest === null) return "not_found";
      if (row.ok === true && row.status === "observed" && typeof row.digest === "string" &&
          /^sha256:[a-f0-9]{64}$/.test(row.digest)) return "observed";
      throw Error("Invalid observation");
    },
    async syntheticAccess() {
      const session = currentSession();
      if (!session) throw Error("Sign in required");
      const resource = "fixture:" + crypto.randomUUID();
      const quote = await send(sandbox, "intent", { resource });
      if (quote.sandbox !== true || quote.resource !== resource || typeof quote.intent !== "string" ||
          currentSession()?.principal !== session.principal) throw Error("Invalid fixture");
      const receipt = await send(sandbox, "receipt", { resource, intent: quote.intent });
      if (receipt.sandbox !== true || receipt.resource !== resource || !Number.isSafeInteger(receipt.expires) ||
          receipt.expires <= Date.now() / 1000 || currentSession()?.principal !== session.principal) {
        throw Error("Invalid fixture");
      }
      return new Date(receipt.expires * 1000);
    },
  };
}
