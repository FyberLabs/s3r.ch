import { siteTestSeaSignup } from "@/lib/identity/site-test-sea-signup";
import { siteTestSquadRetirement } from "@/lib/identity/site-test-squad-retirement";
import { withConfiguredTerminalHandler } from "@/lib/identity/terminal-configured-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = withConfiguredTerminalHandler((request: Request) => siteTestSeaSignup(request));
export const POST = withConfiguredTerminalHandler((request: Request) => siteTestSeaSignup(request));
export const DELETE = withConfiguredTerminalHandler((request: Request) => siteTestSquadRetirement(request));
