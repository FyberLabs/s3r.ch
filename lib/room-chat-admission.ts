import { isForumSignature } from "sociacl-ids/forum-signatures";
/** Signed room-chat boundary. The authority graph must come from the owning
 * authenticated source; legacy local ACL rows cannot establish room authority. */
import { CHAT_BODY_MAX, shortChatEntropy, type ChatMessage } from "./chat";
import { createForumReceiveProofs } from "./forum-receive-proofs";
import { readForumSignature, signForumRecord } from "./forum-sign";
import { encodeKey } from "./identity/check";
import { isSeaPubkey } from "./identity/forum-check";
import type { ForumAuthorityGraph } from "./identity/forum-authority";
import { resolvePrincipalContentSigningKey, type PrincipalContentEvidence } from "./identity/forum-principal-content";
import { signForumRecordOwnerSignoff } from "./identity/forum-record-signoff";
import { seaPairSigningSecret } from "./forum-drawer-browser";
import { recoveryInteger, recoveryObject } from "./identity/forum-recovery-records";
import type { SigningKey } from "./identity/session-keys";
import type { SeaPair } from "./identity/sea";

export type SignedRoomChat = Readonly<ChatMessage & { v: 1; sig: string; bind?: string; acceptance?: unknown }>;
const domain = "s3rch-room-chat/v1";
import { signedRoomMessageId } from "./room-message-id";
export { signedRoomMessageId } from "./room-message-id";
async function principalPrefix(author: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(author)));
  return Array.from(bytes.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
}
const integer = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0);
function payload(input: unknown): ChatMessage | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  try {
    const row = Object.getOwnPropertyDescriptors(input);
    if (Object.values(row).some(p => !("value" in p))) return null;
    const v = Object.fromEntries(Object.entries(row).map(([k, p]) => [k, p.value]));
    if (!signedRoomMessageId(v.id) || typeof v.room !== "string" || !v.room || v.room.length > 512 || v.room.trim() !== v.room ||
        !isSeaPubkey(v.author) || typeof v.body !== "string" || !v.body || v.body.trim() !== v.body || v.body.length > (v.body.startsWith("s3rch-work:v1:") ? 512 : CHAT_BODY_MAX) ||
        !integer(v.ts) || v.v !== 1 || (v.actor !== undefined && v.actor !== "bot")) return null;
    return Object.freeze({ id: v.id, room: v.room, author: v.author, body: v.body, ts: v.ts, v: 1,
      ...(v.actor === "bot" ? { actor: "bot" } : {}) });
  } catch { return null; }
}

// Gun stores nested objects as relations. A bounded scalar keeps the receipt
// attached to this message when map().on() delivers the raw node.
export function gunChatRow<T extends ChatMessage>(row: T) {
  const receipt = (row as ChatMessage & PrincipalContentEvidence).acceptance;
  return receipt === undefined ? row : { ...row, acceptance: JSON.stringify(receipt) };
}

export function decodeGunReceipt(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value.length > 512) return null;
  try { return JSON.parse(value); } catch { return null; }
}

export function signedChatContent(row: SignedRoomChat) {
  const content = payload(row);
  return content && { domain, ...content };
}

/** Shape-only immutable transport snapshot; this does not authenticate the row. */
export function snapshotRoomChatEnvelope(input: unknown): SignedRoomChat | null {
  const parsed = payload(input);
  if (!parsed) return null;
  const descriptor = Object.getOwnPropertyDescriptor(input, "sig");
  const sig = descriptor && "value" in descriptor ? descriptor.value : null;
  if (typeof sig !== "string" || sig.length > 8192) return null;
  const bind = input && typeof input === "object" && Object.hasOwn(input, "bind") ? (input as { bind?: unknown }).bind : undefined;
  if (bind !== undefined && (typeof bind !== "string" || bind.length > 133)) return null;
  const rawReceipt = input && typeof input === "object" && Object.hasOwn(input, "acceptance")
    ? (input as { acceptance?: unknown }).acceptance : undefined;
  let acceptance;
  if (rawReceipt !== undefined) {
    const receipt = recoveryObject(decodeGunReceipt(rawReceipt));
    if (!receipt || Object.keys(receipt).length !== 3 || !recoveryInteger(receipt.acceptedAt) ||
        typeof receipt.observerKey !== "string" || receipt.observerKey.length > 129 ||
        typeof receipt.sig !== "string" || receipt.sig.length > 128) return null;
    acceptance = Object.freeze({ acceptedAt: receipt.acceptedAt, observerKey: receipt.observerKey, sig: receipt.sig });
  }
  return Object.freeze({
    ...parsed, v: 1 as const, sig,
    ...(typeof bind === "string" ? { bind } : {}),
    ...(acceptance !== undefined ? { acceptance } : {}),
  });
}

export type RoomChatReaderSession = "resolving" | "signed-out" | "active";

export const ROOM_CHAT_HOLD_TIMEOUT_MS = 10_000;

function envelopeEvidence(input: unknown): PrincipalContentEvidence | undefined {
  const envelope = recoveryObject(input);
  if (!envelope) return undefined;
  const acceptance = envelope.acceptance !== undefined ? envelope.acceptance : undefined;
  const bind = typeof envelope.bind === "string" ? envelope.bind : undefined;
  return bind !== undefined || acceptance !== undefined ? { acceptance, bind } : undefined;
}

export function createRoomChatAdmission(input: {
  graph: Pick<ForumAuthorityGraph, "writerKey" | "signingKeyAt" | "verifyAsPrincipal" | "principalForKey" | "checkForumSee" | "checkPost">;
  /** Current session signing key, not a wallet address or a caller-supplied principal. */
  readerKey(): SigningKey | null;
  /** Undefined uses readerKey: null means signed-out; non-null means active. */
  readerSession?(): RoomChatReaderSession;
  /** When session is resolving, milliseconds since hold began (for deadline). */
  readerHoldSinceMs?(): number | null;
  holdTimeoutMs?: number;
  /** Protected namespace parent; its revocation always dominates room grants. */
  parent?: string;
  clock?: () => number;
}) {
  const { graph } = input, clock = input.clock ?? (() => Math.floor(Date.now() / 1000));
  const signingKey = (author: string, ts: number, signed: unknown, evidence?: PrincipalContentEvidence) =>
    resolvePrincipalContentSigningKey(graph, author, ts, clock(), signed, evidence);
  const contentSigningRecord = (row: ChatMessage) => {
    const content = payload(row);
    return content ? { domain, ...content } : { domain, ...row };
  };
  const session = (): RoomChatReaderSession =>
    input.readerSession?.() ?? (input.readerKey() ? "active" : "signed-out");
  const holdTimeoutMs = input.holdTimeoutMs ?? ROOM_CHAT_HOLD_TIMEOUT_MS;
  function retainAllowed(row: ChatMessage, key: string): boolean {
    if (!allowed(row, key, false)) return false;
    const mode = session();
    if (mode === "resolving") {
      const since = input.readerHoldSinceMs?.();
      if (since !== null && since !== undefined && Date.now() - since > holdTimeoutMs) return false;
      return true;
    }
    if (mode === "signed-out") return false;
    return allowed(row, key, true);
  }
  // Cryptographic queue priority only, never display authority. Keep a bounded
  // cache of source-verified keys through transient authority refreshes.
  const queueKeys = new Map<string, string>();
  async function authenticateEnvelope(row: SignedRoomChat): Promise<boolean | null> {
    const at = clock();
    const current = graph.writerKey(row.author, row.ts, at);
    if (current) {
      queueKeys.delete(row.author); queueKeys.set(row.author, current);
      if (queueKeys.size > 128) queueKeys.delete(queueKeys.keys().next().value!);
    }
    const resolved = current ?? signingKey(row.author, row.ts, contentSigningRecord(row), { bind: row.bind, acceptance: row.acceptance });
    const key = resolved ?? queueKeys.get(row.author);
    if (!key) return null;
    try {
      if (!isForumSignature(row.sig) || !row.id.startsWith(`s3rch:chat:${await principalPrefix(row.author)}`)) return false;
      // Existing Gun SEA verification uses asynchronous WebCrypto. The ingress
      // queue bounds and serializes this work before protected queue allocation.
      const decoded = await readForumSignature(row.sig, key), signed = payload(decoded);
      return !!signed && !!decoded && typeof decoded === "object" &&
        (decoded as {domain?: unknown}).domain === domain && JSON.stringify(signed) === JSON.stringify(payload(row));
    } catch { return false; }
  }
  const proofs = createForumReceiveProofs({
    key: principal => graph.writerKey(principal, clock(), clock()),
    ready: () => integer(clock()), verify: readForumSignature,
  });
  function allowed(row: ChatMessage, key: string, requireReader = true): boolean {
    const at = clock(), readerKey = input.readerKey();
    const reader = readerKey && graph.principalForKey(readerKey, at);
    if (requireReader && !reader) return false;
    const chat = row as SignedRoomChat;
    if (!integer(at) || row.ts > at || signingKey(row.author, row.ts, contentSigningRecord(row), { bind: chat.bind, acceptance: chat.acceptance }) !== key) {
      return false;
    }
    if (input.parent) {
      if (!graph.checkForumSee(input.parent, row.author, at).allowed || !graph.checkPost(input.parent, row.author, at).allowed) {
        return false;
      }
      if (reader && !graph.checkForumSee(input.parent, reader, at).allowed) return false;
    }
    if (!graph.checkForumSee(row.room, row.author, at).allowed || !graph.checkPost(row.room, row.author, at).allowed) {
      return false;
    }
    return !requireReader || (!!reader &&
      graph.checkForumSee(row.room, reader, at).allowed);
  }
  async function receive(input: unknown, room: string, transportKey: string): Promise<SignedRoomChat | null> {
    const envelope = snapshotRoomChatEnvelope(input), parsed = payload(envelope);
    if (!envelope || !parsed || parsed.room !== room || encodeKey(parsed.id) !== transportKey) return null;
    const sig = envelope.sig;
    const at = clock(), evidence = envelopeEvidence(envelope);
    const signed = { domain, ...parsed };
    const key = signingKey(parsed.author, parsed.ts, signed, evidence);
    const chatRow = Object.freeze({
      ...parsed,
      ...(typeof evidence?.bind === "string" ? { bind: evidence.bind } : {}),
      ...(evidence?.acceptance !== undefined ? { acceptance: evidence.acceptance } : {}),
    }) as SignedRoomChat;
    if (!key || !allowed(chatRow, key) || !parsed.id.startsWith(`s3rch:chat:${await principalPrefix(parsed.author)}`)) return null;
    const currentKey = graph.writerKey(parsed.author, parsed.ts, at);
    const finish = (decoded: unknown) => {
      const verified = payload(decoded);
      if (!verified || !decoded || typeof decoded !== "object" || (decoded as { domain?: unknown }).domain !== domain ||
          JSON.stringify(verified) !== JSON.stringify(parsed)) return null;
      return Object.freeze({
        ...verified, v: 1 as const, sig,
        ...(typeof evidence?.bind === "string" ? { bind: evidence.bind } : {}),
        ...(evidence?.acceptance !== undefined ? { acceptance: evidence.acceptance } : {}),
      });
    };
    if (currentKey && key === currentKey) {
      const proof = proofs.begin();
      const decoded = await proof.read(sig, parsed.author);
      const row = finish(decoded);
      return row && proof.retain(row, () => retainAllowed(chatRow, key)) && proofs.valid(row) ? row : null;
    }
    try {
      const row = finish(await readForumSignature(sig, key));
      return row && retainAllowed(chatRow, key) ? row : null;
    } catch {
      return null;
    }
  }
  return Object.freeze({
    receive,
    authenticateEnvelope,
    canRead(room: string): boolean {
      const at = clock(), key = input.readerKey(), reader = key && graph.principalForKey(key, at);
      return integer(at) && !!reader && (!input.parent || graph.checkForumSee(input.parent, reader, at).allowed) &&
        graph.checkForumSee(room, reader, at).allowed;
    },
    canCompose(room: string, currentPair: () => SeaPair | null): boolean {
      const pair = currentPair(), at = clock();
      const author = pair && graph.principalForKey(pair.pub, at);
      return !!pair && !!author && allowed({ id: "", room, author, body: "", ts: at, v: 1 }, pair.pub);
    },
    valid: (row: ChatMessage) => {
      const chat = row as SignedRoomChat;
      const at = clock();
      const key = signingKey(row.author, row.ts, contentSigningRecord(row), { bind: chat.bind, acceptance: chat.acceptance });
      if (!key || !retainAllowed(chat, key)) return false;
      const current = graph.writerKey(row.author, row.ts, at);
      if (current && key === current) return proofs.valid(row);
      return typeof chat.bind === "string" && chat.acceptance !== undefined;
    },
    readable: (rows: readonly ChatMessage[], room: string) =>
      rows.filter(row => {
        if (row.room !== room) return false;
        const chat = row as SignedRoomChat;
        const at = clock();
        const key = signingKey(row.author, row.ts, contentSigningRecord(row), { bind: chat.bind, acceptance: chat.acceptance });
        if (!key || !retainAllowed(chat, key)) return false;
        const current = graph.writerKey(row.author, row.ts, at);
        if (current && key === current) return proofs.valid(row);
        return typeof chat.bind === "string" && chat.acceptance !== undefined;
      }),
    reset: () => { proofs.reset(); queueKeys.clear(); },
    async compose(room: string, body: string, currentPair: () => SeaPair | null): Promise<SignedRoomChat | null> {
      const pair = currentPair(), at = clock();
      if (!pair || !integer(at)) return null;
      const author = graph.principalForKey(pair.pub, at);
      if (!author) return null;
      const prefix = await principalPrefix(author);
      const row = payload({ id: `s3rch:chat:${prefix}${shortChatEntropy(16)}`, room, body: body.trim(), author, ts: at, v: 1 });
      if (!row || !allowed(row, pair.pub)) return null;
      const signed = { domain, ...row };
      const secret = seaPairSigningSecret(pair);
      const bind = secret && author ? signForumRecordOwnerSignoff(secret, signed, author, pair.pub) : null;
      const sig = await signForumRecord(signed, pair);
      if (!sig || currentPair() !== pair || !allowed(row, pair.pub)) return null;
      const admitted = await receive({ ...row, sig, ...(bind ? { bind } : {}) }, room, encodeKey(row.id));
      return currentPair() === pair && admitted && proofs.valid(admitted) ? admitted : null;
    },
  });
}
export type RoomChatAdmission = ReturnType<typeof createRoomChatAdmission>;
