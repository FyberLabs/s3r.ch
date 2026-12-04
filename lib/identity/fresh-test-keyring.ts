import type { KeyringMaterial } from "sociacl-ids/keyring";
import type { SeaPair } from "./sea";
import { TEST_SIGNUP_ORIGIN } from "./test-sea-signup";

let fresh: KeyringMaterial | undefined;

function randomHex() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  try {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  } finally {
    bytes.fill(0);
  }
}

/** Only a newly admitted TEST genesis can start with empty history. This
 * browser owns the material until the fixture's direct transfer completes. */
export function rememberFreshTestKeyring(pair: SeaPair, origin: string) {
  if (origin !== TEST_SIGNUP_ORIGIN) return;
  fresh = {
    ...pair,
    principal: pair.pub,
    genesisEpub: pair.epub,
    contentEpoch: 0,
    rotationSeq: 0,
    laneId: randomHex(),
    contactLaneSecret: randomHex(),
    retired: [],
    priorLanes: [],
    priorContactSecrets: [],
  };
}

export function readFreshTestKeyring(pair: SeaPair, origin: string): KeyringMaterial | undefined {
  return origin === TEST_SIGNUP_ORIGIN && fresh?.pub === pair.pub &&
    fresh.epub === pair.epub && fresh.priv === pair.priv && fresh.epriv === pair.epriv
    ? structuredClone(fresh) : undefined;
}
