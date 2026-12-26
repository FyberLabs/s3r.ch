import { accessToken } from "./identity/browser-login";

// Public endpoints identify service collections. Only deployment configuration
// can select a destination. A forum ID or object ID cannot change the origin.
export function serviceTarget(resource: string, routes: Record<string, string | undefined>) {
  const [path, query] = resource.split("?");
  const [, service, ...parts] = path.split("/");
  const base = Object.hasOwn(routes, service) ? routes[service] : undefined;
  if (!resource.startsWith("/") || !base || resource.includes("#") ||
      parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw Error("Unknown service operation");
  const url = new URL(base);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      (typeof location !== "undefined" && url.origin === location.origin)) throw Error("Invalid service URL");
  if (parts.length) url.pathname = url.pathname.replace(/\/$/, "") + "/" + parts.join("/");
  if (query) url.search = query;
  return url;
}

export const spanFetch: typeof fetch = async (resource, init) => {
  if (typeof resource !== "string") throw Error("Expected a service operation");
  const url = serviceTarget(resource, {
    turn: process.env.NEXT_PUBLIC_TURN_URL,
    media: process.env.NEXT_PUBLIC_MEDIA_URL,
    contacts: process.env.NEXT_PUBLIC_CONTACTS_URL,
    vault: process.env.NEXT_PUBLIC_VAULT_URL,
    grants: process.env.NEXT_PUBLIC_GRANTS_URL,
    forums: process.env.NEXT_PUBLIC_FORUMS_URL,
    statements: process.env.NEXT_PUBLIC_SQUAD_STATEMENTS_URL,
  });
  const headers = new Headers(init?.headers);
  headers.set("Authorization", "Bearer " + accessToken());
  return fetch(url, { ...init, headers, credentials: "omit", mode: "cors", redirect: "error", cache: "no-store" });
};
