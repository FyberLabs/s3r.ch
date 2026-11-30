/** Max POST body for /api/squad/create (bootstrap rows + label + forumId). */
export const SQUAD_CREATE_BODY_BYTE_CAP = 64 * 1024;

export async function readBoundedSquadCreateBody(request: Request, maximum = SQUAD_CREATE_BODY_BYTE_CAP): Promise<unknown> {
  const length = request.headers.get("content-length");
  if (length) {
    const parsed = Number(length);
    if (!Number.isFinite(parsed) || parsed > maximum) throw new SquadCreateBodyError("too-large");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new SquadCreateBodyError("empty");
  const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(2000)]);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  deadline.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      deadline.throwIfAborted();
      const part = await reader.read();
      deadline.throwIfAborted();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximum) throw new SquadCreateBodyError("too-large");
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    deadline.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export class SquadCreateBodyError extends Error {
  constructor(readonly code: "too-large" | "empty" | "invalid") {
    super(code);
    this.name = "SquadCreateBodyError";
  }
}