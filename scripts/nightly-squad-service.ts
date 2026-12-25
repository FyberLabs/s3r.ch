import type { Page } from "playwright-core";
import { serviceTarget } from "../lib/spanopticon";
import { TEST_SIGNUP_ORIGIN } from "../lib/identity/test-sea-signup";

export function forumTarget(path: string) {
  const url = serviceTarget(path, { forums: process.env.NEXT_PUBLIC_FORUMS_URL });
  if (url.origin === TEST_SIGNUP_ORIGIN) throw Error("External forum collection required");
  return url.href;
}

// Keep the owner's bearer inside the signed-in browser and use the same client as the UI.
export function ownerOperation(page: Page, forum: string, data?: object) {
  return page.evaluate(async ({ forum, data, origin }) => {
    if (location.origin !== origin) throw Error("Unexpected owner site");
    const client = (window as Window & { squadOperations?: {
      forum: string;
      project: (data: object, signal: AbortSignal) => Promise<Response>;
      roster: (signal: AbortSignal) => Promise<Response>;
    } }).squadOperations;
    if (client?.forum !== forum) throw Error("Owner forum unavailable");
    const signal = AbortSignal.timeout(12_000);
    const response = await (data ? client.project(data, signal) : client.roster(signal));
    if (response.status !== 200) throw Error("Squad owner operation refused");
    return { body: await response.json(), binding: response.headers.get("X-S3RCH-Roster-Binding") };
  }, { forum, data, origin: TEST_SIGNUP_ORIGIN });
}
