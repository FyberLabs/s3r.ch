import { admitBrowserStatement } from "./forum-statement-browser";
import { signBrowserAssignment, type AssignmentSigningApproval } from "./assignment-browser-sign";
import { createSquadBrowserSource } from "./squad-browser-source";
import { currentSession } from "./identity/browser-login";
import { spanFetch } from "./spanopticon";
import type { SeaPair } from "./identity/sea";

export type SquadConnectionState = "disconnected" | "connecting" | "connected";
/** Bind signing and each request to the same verified login. */
export function createSquadConnection(input: Omit<Parameters<typeof createSquadBrowserSource>[0], "signPlan" | "signStatement"> & {
  origin: string; session?: () => {currentKey:string; expiresAt:number} | null; approveAssignment?: (preview: AssignmentSigningApproval) => Promise<boolean>; onState?: (state: SquadConnectionState) => void;
}) {
  let signingPair: SeaPair | null = null;
  const session = input.session ?? currentSession;
  const valid = () => authenticated && session() === authenticated.identity && Date.now() < authenticated.until;
  const browser = createSquadBrowserSource({ ...input, async fetch(url, init) {
    if (!valid()) throw Error("Squad session changed");
    const response = await (input.fetch ?? spanFetch)(url, init);
    if (!valid()) {
      await response.body?.cancel();
      throw Error("Squad session changed");
    }
    return response;
  }, async signStatement(item, context) {
    if (!signingPair || !valid() || !input.statementEndpoint) throw Error("Squad signing key unavailable");
    return admitBrowserStatement({ item, pair: signingPair, squad: input.squad, config: input.config, endpoint: input.statementEndpoint, ...context });
  }, async signPlan(plan, requested, context) {
    if (!signingPair || !valid()) throw Error("Squad signing key unavailable");
    return signBrowserAssignment({ plan, requested, pair: signingPair, config: input.config, ...context,
      approve: input.approveAssignment ?? (async () => false) });
  } });
  let disposed = false, generation = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let authenticated: { identity: NonNullable<ReturnType<typeof session>>; until: number } | null = null;
  function invalidate() {
    generation++;
    authenticated = null;
    signingPair = null;
    clearTimeout(expiry);
    browser.deactivate();
    input.onState?.("disconnected");
  }
  return Object.freeze({
    source: browser.source,
    sessionKey: () => valid() ? signingPair?.pub ?? null : null,
    async selectKey(pair: SeaPair | null) {
      if (disposed) return false;
      invalidate();
      if (!pair) return true;
      const identity = session();
      if (!identity || identity.currentKey !== pair.pub || !(identity.expiresAt > Date.now())) return false;
      const epoch = generation;
      const until = Math.min(identity.expiresAt, Date.now() + 240_000);
      signingPair = { ...pair };
      authenticated = { identity, until };
      browser.activate();
      expiry = setTimeout(invalidate, Math.max(0, until - Date.now()));
      input.onState?.("connected");
      return epoch === generation && !!valid();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      invalidate();
      browser.dispose();
    },
  });
}
