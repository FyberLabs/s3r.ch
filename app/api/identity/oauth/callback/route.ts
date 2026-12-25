import { withConfiguredTerminalHandler } from "@/lib/identity/terminal-configured-route";
import { finishStartupOAuth } from "@/lib/identity/startup-oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function nativeGET(request: Request) {
  return finishStartupOAuth(request);
}

export const GET = withConfiguredTerminalHandler(nativeGET);
