export type CaptureGrant = Readonly<{ id: string; expires: number; confirmed: boolean }>;

export function restoreCapture(raw: string | null, now: number): CaptureGrant | null {
  try {
    const saved = JSON.parse(raw ?? "null");
    if (typeof saved?.id !== "string" || !saved.id || !Number.isSafeInteger(saved.expires) ||
        saved.expires <= now || saved.expires > now + 300) return null;
    return { id: saved.id, expires: saved.expires, confirmed: saved.confirmed === true };
  } catch {
    return null;
  }
}

export function pendingCapture(saved: CaptureGrant | null, now: number): CaptureGrant {
  if (saved && saved.expires > now) return saved;
  return { id: crypto.randomUUID(), expires: now + 300, confirmed: false };
}
