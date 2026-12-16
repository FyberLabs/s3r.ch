import { readFile } from "node:fs/promises";
import { channel } from "node:diagnostics_channel";
import { AsyncLocalStorage } from "node:async_hooks";
import { terminalRuntimeConfig } from "./terminal-runtime-config";
import type { createTerminalServingRouter } from "./terminal-serving-router";
type Native = () => Promise<Response>;
type Router = Awaited<ReturnType<typeof createTerminalServingRouter>>;
const key = Symbol.for("s3rch.terminal.router.v1");
const shared = globalThis as typeof globalThis & { [key]?: { native: AsyncLocalStorage<Native>; router: Promise<Router> } };
const refused = () => Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
async function walletJournalKey(request: Request) {
  const file = process.env.S3RCH_WALLET_JOURNAL_KEY_FILE;
  if (!file) return undefined;
  const key = (await readFile(file, { encoding: "utf8", signal: request.signal })).trimEnd();
  if (!/^[\x21-\x7e]{1,4096}$/.test(key)) return undefined;
  return key;
}
/** Every route bundle shares only immutable configuration and request-local ALS. */
export async function configuredTerminalRequest(request: Request, native: Native): Promise<Response> {
  try {
    if (request.headers.has("x-infra-wallet-run") || request.headers.has("x-infra-wallet-acl")) {
      const controllerKey = await walletJournalKey(request);
      const tenant = process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID;
      if (!controllerKey || !tenant) return refused();
      const { createWalletJournalAuthority } = await import("./wallet-journal-authority");
      const { withTerminalRun } = await import("./terminal-run");
      return withTerminalRun(request, createWalletJournalAuthority(request, { controllerKey, tenant }, process.env),
        native, () => true, request.headers.get("x-infra-wallet-acl") ?? undefined);
    }
    const snapshot = terminalRuntimeConfig();
    if (!snapshot.config) return await native();
    if (!shared[key]) {
      const callbacks = new AsyncLocalStorage<Native>(), env = Object.freeze({ ...process.env });
      const router = import("./terminal-serving-router").then(module => module.createTerminalServingRouter({
        config: snapshot.raw!, env, experimentsEnabled: env.S3RCH_EXPERIMENTS_ENABLED === "1",
      }, async () => {
        const current = callbacks.getStore();
        if (!current) throw Error("Native request context unavailable");
        return current();
      })).catch(error => {
        // Local diagnostics only: never expose initialization details to clients.
        channel("s3rch.terminal.initialization").publish({ error });
        throw error;
      });
      shared[key] = { native: callbacks, router };
    }
    const state = shared[key];
    return await state.native.run(native, async () => (await state.router).request(request));
  } catch (error) { channel("s3rch.terminal.rejection").publish({ error }); return refused(); }
}
export function withConfiguredTerminalHandler<A extends unknown[]>(native: (request: Request, ...args: A) => Response | Promise<Response>) {
  return (request: Request, ...args: A): Promise<Response> => configuredTerminalRequest(request, async () => native(request, ...args));
}
