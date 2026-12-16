import { readFile } from "node:fs/promises";

const state = globalThis as typeof globalThis & { walletJournalDisabledLogged?: boolean };

function disabled() {
  if (!state.walletJournalDisabledLogged) {
    state.walletJournalDisabledLogged = true;
    console.info("Wallet journal verification disabled: no usable mounted key file.");
  }
  return undefined;
}

export async function readWalletJournalKey(file: string | undefined, signal?: AbortSignal) {
  if (!file) return disabled();
  try {
    const key = (await readFile(/* turbopackIgnore: true */ file, { encoding: "utf8", signal })).replace(/\r?\n$/, "");
    return /^[\x21-\x7e]{1,4096}$/.test(key) ? key : disabled();
  } catch (error) {
    if (signal?.aborted) throw error;
    return disabled();
  }
}
