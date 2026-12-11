import { p256 } from "@noble/curves/nist.js";
import { base64UrlToBytes, bytesToBase64Url } from "./base64url";

/** Validate the separate P-256 ECDH public key used to wrap media. */
export function isSeaEncryptionKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(value)) return false;
  try {
    const coordinates = value.split(".").map(base64UrlToBytes);
    if (coordinates.map(bytesToBase64Url).join(".") !== value) return false;
    p256.Point.fromBytes(Uint8Array.of(4, ...coordinates[0], ...coordinates[1])).assertValidity();
    return true;
  } catch { return false; }
}
