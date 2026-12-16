import { readFile } from "node:fs/promises";

export async function readWalletJournalKey(file: string | undefined, signal: AbortSignal) {
  if (!file) return undefined;
  const key = (await readFile(file, { encoding: "utf8", signal })).replace(/\r?\n$/, "");
  return /^[\x21-\x7e]{1,4096}$/.test(key) ? key : undefined;
}
