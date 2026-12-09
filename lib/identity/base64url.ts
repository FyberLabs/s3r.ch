export function bytesToBase64Url(bytes: Uint8Array): string {
  const bin = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return globalThis.btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replaceAll("=", "");
}

export function base64UrlToBytes(value: string): Uint8Array {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid base64url.");
  }
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const bin = globalThis.atob(padded + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
