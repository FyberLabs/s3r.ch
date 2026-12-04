import { createHash } from "node:crypto";

export function testSquadFixtureToken(value: string) {
  const match = /^(\d{10})\.([a-f0-9]{64})$/.exec(value);
  if (!match) return null;
  return {
    id: createHash("sha256").update("s3rch-test-squad-v1\0" + value).digest("hex"),
    until: Number(match[1]),
  };
}

export function testSquadMachineId(id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Invalid TEST Squad fixture ID");
  const bytes = Buffer.from(id.slice(0, 32), "hex");
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
