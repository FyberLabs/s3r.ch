import { serviceSecret } from "./service-secret";
import { getSquadForumServer } from "./squad-forum-server";
import { getProductionForumAuthority } from "./identity/forum-authority-runtime";
import { parseMediaReaderConfig } from "./media-wrap-service";
import { createContactService } from "./contact-service";
import { isFreshDeviceRunActor } from "./identity/site-test-sea-signup";
import { terminalWorkBinding } from "./identity/terminal-run";

let cached: { raw: string; site: unknown; service: ReturnType<typeof createContactService> } | undefined;

export function getContactService() {
  const raw = serviceSecret(process.env, "S3RCH_CONTACT_READER_BINDINGS");
  if (raw === undefined) { cached = undefined; return null; }
  const site = getSquadForumServer();
  if (!site) throw Error("Contact identity unavailable");
  if (cached?.raw === raw && cached.site === site) return cached.service;
  cached = undefined;
  const config = parseMediaReaderConfig(raw);
  if (config.tenant !== process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID) throw Error("Contact tenant mismatch");
  const resolveReader = async (request: Request, signal: AbortSignal) => {
    const at = Math.floor(Date.now() / 1000);
    const session = await site.services.authenticate(request);
    if (!session) return null;
    const snapshot = await site.source.read(at, signal);
    const authority = getProductionForumAuthority(site.config, () => Math.floor(Date.now() / 1000));
    const result = await authority.refresh(snapshot, at);
    signal.throwIfAborted();
    if (!result.ok || result.diagnostics.length || Math.floor(Date.now() / 1000) !== at) return null;
    const principal = authority.graph.principalForKey(session.key, at);
    const run = terminalWorkBinding();
    if (run?.run.endsWith("-s3rch-device-transfer") &&
        (!principal || !await isFreshDeviceRunActor(principal, process.env, fetch))) return null;
    return principal;
  };
  const runKey = process.env.S3RCH_CONTACTS_RUN_API_KEY;
  if (runKey !== undefined && !/^[\x21-\x7e]{1,4096}$/.test(runKey)) throw Error("Invalid Contacts run credential");
  const service = createContactService(config, site.origin, resolveReader, undefined, undefined, runKey,
    serviceSecret(process.env, "S3RCH_SERVICE_CREDENTIAL"));
  cached = { raw, site, service };
  return service;
}
