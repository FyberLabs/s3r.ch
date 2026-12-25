import { spanFetch } from "./spanopticon";

export function squadProjectRequest(forum: string, body: object, signal: AbortSignal) {
  return spanFetch("/forums/" + encodeURIComponent(forum) + "/project", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, forum }),
  });
}

export function squadRosterRequest(forum: string, signal: AbortSignal) {
  return spanFetch("/forums/" + encodeURIComponent(forum) + "/visor-roster", { signal });
}
