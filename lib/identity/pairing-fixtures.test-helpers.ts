import { readFileSync } from "node:fs";

const paths = {
  "account-keyring": "encrypted-discovery/account-keyring.json",
  "browser-keyring": "encrypted-discovery/browser-keyring.json",
  "recovery-copy": "encrypted-discovery/recovery-copy.json",
  "recovery-legacy-strength": "encrypted-discovery/recovery-legacy-strength.json",
  records: "ids/records.json",
};

export function fixture(name: keyof typeof paths) {
  return JSON.parse(readFileSync(new URL(`../.pairing-test-vectors/vectors/${paths[name]}`, import.meta.url), "utf8"));
}
