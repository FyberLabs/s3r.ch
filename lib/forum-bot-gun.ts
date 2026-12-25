import type { ForumAuthorityGraph } from "./identity/forum-authority";
import { resolvePrincipalSigningKeyForForumSignature, type PrincipalContentEvidence } from "./identity/forum-principal-content";
import { decodeGunReceipt } from "./room-chat-admission";
import { recoveryObject } from "./identity/forum-recovery-records";
import type { SignedBotStatement } from "./forum-bot-channel";
import type { createForumBotWorker } from "./forum-bot-worker";
import { forumStatementFromNode } from "./forum-squad";
import { parseBotMessage, type BotTaskMessage } from "./forum-bot-protocol";
import { sameEmbeddedPrincipal } from "./identity/forum-check";
import { readForumSignature, signatureOf } from "./forum-sign";
/** Watches only individually authorized statement objects from the provisioned
 * authority source. It never scans a global feed or treats Gun as complete.
 * Reconnect replays retained statements; the inbox, not Gun ordering, deduplicates.
 */
export function createForumBotGunTransport(input: {
  gun: any; tenant: string; forum: string; principal: string; authority: ForumAuthorityGraph;
  principals: readonly string[]; worker: ReturnType<typeof createForumBotWorker>; clock?: () => number;
}) {
  const { gun, forum, principal, authority, worker } = input, principals = [...input.principals];
  const clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const watches = new Map<string, any>(), incoming = new Map<string, unknown>();
  const tasks = new Map<string, { envelope: SignedBotStatement; parent: string | null }>(), delivered = new Set<string>();
  let closed = false;
  return Object.freeze({
    async tick() {
      if (closed) return;
      const at = clock();
      if (!authority.checkForumSee(forum, principal, at).allowed) {
        for (const watch of watches.values()) watch.off?.(); watches.clear(); incoming.clear(); return;
      }
      const ids = new Set(principals.flatMap(p => authority.ownedObjects(p, at)).filter(id => id.startsWith("stmt_") &&
        authority.checkForumSee(id, principal, at).allowed));
      if (ids.size > 512) throw Error("Bot statement watch capacity reached");
      for (const [id, watch] of watches) if (!ids.has(id)) { watch.off?.(); watches.delete(id); incoming.delete(id); }
      for (const id of ids) if (!watches.has(id)) {
        watches.set(id, {});
        const watch = gun.get("s3rch").get("items").get(id).on((data: unknown) => {
          if (closed || !data || !watches.has(id)) return;
          // Bound records before retaining untrusted transport input.
          try { const text = JSON.stringify(data); if (text.length <= 65536) incoming.set(id, JSON.parse(text)); } catch {}
        });
        watches.set(id, watch);
      }
      const events: [string, SignedBotStatement][] = [];
      const candidates: [BotTaskMessage, SignedBotStatement][] = [];
      for (const [id, raw] of [...incoming]) {
        if (delivered.has(id) && ![...tasks.values()].some(task => task.envelope.id === id)) { incoming.delete(id); continue; }
        const hint = forumStatementFromNode(raw, forum), sig = signatureOf(raw);
        if (!hint || hint.id !== id || !sig) { incoming.delete(id); continue; }
        const rawEnvelope = recoveryObject(raw);
        const bind = rawEnvelope && typeof rawEnvelope.bind === "string" ? rawEnvelope.bind : undefined;
        const acceptance = decodeGunReceipt(rawEnvelope?.acceptance);
        const evidence: PrincipalContentEvidence | undefined =
          bind !== undefined || acceptance !== undefined ? { acceptance, bind } : undefined;
        const at = clock();
        const resolved = await resolvePrincipalSigningKeyForForumSignature(
          authority, hint.author, hint.ts, at, sig, evidence, readForumSignature,
        );
        if (!resolved) continue;
        const { record: decoded } = resolved;
        const item = forumStatementFromNode(decoded, forum), message = parseBotMessage(item?.body);
        if (!item || item.id !== id || item.author !== hint.author || item.ts !== hint.ts || !message || message[1] !== input.tenant ||
            !sameEmbeddedPrincipal(item.author, id) ||
            !authority.checkDirectSee(id, item.author, clock()).allowed || !authority.checkPost(id, item.author, clock()).allowed ||
            !authority.checkForumSee(id, principal, clock()).allowed) { incoming.delete(id); continue; }
        const envelope = Object.freeze({
          id, author: item.author, issuedAt: item.ts, signature: sig,
          ...(typeof evidence?.bind === "string" ? { bind: evidence.bind } : {}),
          ...(evidence?.acceptance !== undefined ? { acceptance: evidence.acceptance } : {}),
        });
        if (message[0] === "task") {
          candidates.push([message, envelope]);
        } else {
          events.push([id, envelope]);
        }
      }
      // Transport order cannot reserve a task identity. Authenticate the full
      // prefix first, including roots addressed to another bot in this chain.
      for (let pass = 0; pass < 5; pass++) {
        let progress = false;
        for (const [message, envelope] of candidates) {
          const old = tasks.get(message[2]);
          if (old) {
            if (old.envelope.id !== envelope.id || old.envelope.signature !== envelope.signature) {
              incoming.delete(envelope.id);
              continue;
            }
            if (!envelope.acceptance || JSON.stringify(old.envelope) === JSON.stringify(envelope)) continue;
          }
          if (!old && tasks.size >= 4096) continue;
          const chain: SignedBotStatement[] = [envelope], seen = new Set<string>([message[2]]);
          let next = message[6];
          while (next && chain.length <= 5 && !seen.has(next)) {
            seen.add(next); const parent = tasks.get(next); if (!parent) break;
            chain.unshift(parent.envelope); next = parent.parent;
          }
          if (next || chain.length > 5) continue;
          try { await worker.inspect(chain); } catch { continue; }
          tasks.set(message[2], { envelope, parent: message[6] }); progress = true;
          if (delivered.has(envelope.id)) incoming.delete(envelope.id);
        }
        if (!progress) break;
      }
      for (const [taskId, entry] of tasks) {
        if (delivered.has(entry.envelope.id)) continue;
        const chain: SignedBotStatement[] = [], seen = new Set<string>(); let next: string | null = taskId;
        while (next && chain.length <= 5 && !seen.has(next)) {
          seen.add(next); const link = tasks.get(next); if (!link) break;
          chain.unshift(link.envelope); next = link.parent;
        }
        if (next || chain.length > 5) continue;
        try { await worker.deliver(chain); delivered.add(entry.envelope.id); incoming.delete(entry.envelope.id); } catch { /* Not this bot, or authority is not currently available. */ }
      }
      for (const [id, envelope] of events) {
        try { await worker.event(envelope); delivered.add(id); incoming.delete(id); } catch { /* Retry after task proofs arrive. */ }
      }
      if (delivered.size > 4096) throw Error("Bot delivery capacity reached");
    },
    async put(node: Record<string, unknown>) {
      if (closed || typeof node.id !== "string") throw Error("Bot transport unavailable");
      const id = node.id;
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Bot publication acknowledgement unavailable")), 1500);
        gun.get("s3rch").get("items").get(id).put(node.acceptance === undefined ? node : { ...node, acceptance: JSON.stringify(node.acceptance) }, (ack: any) => {
          clearTimeout(timer); if (ack?.err) reject(Error("Bot publication refused")); else resolve();
        });
      });
    },
    close() { closed = true; for (const watch of watches.values()) watch.off?.(); watches.clear(); incoming.clear(); tasks.clear(); },
  });
}
