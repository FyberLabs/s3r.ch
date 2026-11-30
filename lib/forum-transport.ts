import { isSeparateChatSoul } from "@/lib/identity/forum-check";

/** Traverse a built forum/feed soul without splitting the dot inside a SEA key.
 * This is transport only: callers must authenticate and authorize every write.
 */
export function forumSoulNode<T extends { get(key: string): T }>(gun: T, soul: string): T | null {
  if (isSeparateChatSoul(soul)) return null;
  const parts = soul.split("/");
  if (parts.some((part) => part.length === 0)) return null;
  let node = gun;
  for (const part of parts) node = node.get(part);
  return node;
}


/** Publish transport only; caller supplies the already checked signed record. */
export function putForumSoul<T extends { get(key: string): T; put(data: any): any }>(
  gun: T | null, soul: string, data: unknown, live: boolean): boolean {
  if (!live || !gun) return false;
  const node = forumSoulNode(gun, soul);
  if (!node) return false;
  node.put(data);
  return true;
}

/** Acknowledged Gun put with timeout; false when relay is down or times out. */
export function putForumSoulAcknowledged<T extends { get(key: string): T; put(data: unknown, ack?: (ack: { err?: unknown }) => void): unknown }>(
  gun: T | null,
  soul: string,
  data: unknown,
  live: boolean,
  timeoutMs = 5_000,
): Promise<boolean> {
  if (!live || !gun) return Promise.resolve(false);
  const node = forumSoulNode(gun, soul);
  if (!node) return Promise.resolve(false);
  return new Promise(resolve => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      node.put(data, (ack: { err?: unknown }) => finish(!!ack && !ack.err));
    } catch {
      finish(false);
    }
  });
}
