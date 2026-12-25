const endpoints = {
  media: () => process.env.NEXT_PUBLIC_FEED_MEDIA_URL,
  live: () => process.env.NEXT_PUBLIC_LIVE_URL,
  conversation: () => process.env.NEXT_PUBLIC_CONVERSATION_URL,
  ingest: () => process.env.NEXT_PUBLIC_INGEST_URL,
};

export function gatewayUrl(operation: keyof typeof endpoints, params?: URLSearchParams) {
  const raw = endpoints[operation]();
  if (!raw || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.origin === globalThis.location?.origin) return undefined;
  url.search = params?.toString() ?? "";
  return url.href;
}

export async function gatewayFetch(operation: Exclude<keyof typeof endpoints, "media">,
  options: RequestInit, params?: URLSearchParams) {
  const url = gatewayUrl(operation, params);
  if (!url) throw Error("Public feed gateway unavailable");
  return fetch(url, {...options, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer"});
}
