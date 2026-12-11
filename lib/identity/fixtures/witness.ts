import { p384 } from "@noble/curves/nist.js";

const encode = (value: string | Uint8Array) => Buffer.from(value).toString("base64url");

/** Public synthetic witness for isolated identity contracts. */
export function witnessFixture(seed: number, kid: string, notBefore: number, notAfter: number) {
  const secret = new Uint8Array(48);
  secret[47] = seed;
  const point = p384.getPublicKey(secret, false);
  const jwk = { kty: "EC" as const, crv: "P-384" as const, kid,
    x: encode(point.subarray(1,49)), y: encode(point.subarray(49)), notBefore, notAfter };
  function signInput(input: string) {
    return input + "." + encode(p384.sign(new TextEncoder().encode(input), secret, {prehash:true, lowS:true, format:"compact"}));
  }
  function attest(claims: Record<string, unknown>) {
    return signInput(encode(JSON.stringify({alg:"ES384", kid})) + "." + encode(JSON.stringify(claims)));
  }
  return { jwk, attest, signInput };
}
