import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_STARTUP_ORGANIZATION_SLUGS, readStartupOrganizationSlugs } from "./startup-slug-allowlist";

test("default startup organization slug pack is example and hyperme.sh", () => {
  assert.deepEqual(readStartupOrganizationSlugs({}, () => { throw Error("unreachable"); }), DEFAULT_STARTUP_ORGANIZATION_SLUGS);
});

test("configured slug pack requires the default members", () => {
  const readText = (path: string) => {
    assert.equal(path, "/etc/s3rch/startup-slugs.json");
    return JSON.stringify(["example", "hyperme.sh", "tenant-a"]);
  };
  assert.deepEqual(readStartupOrganizationSlugs({ S3RCH_STARTUP_ORGANIZATION_SLUGS_PATH: "/etc/s3rch/startup-slugs.json" }, readText),
    ["example", "hyperme.sh", "tenant-a"]);
});

test("configured slug pack refuses malformed, incomplete and duplicated packs", () => {
  const env = { S3RCH_STARTUP_ORGANIZATION_SLUGS_PATH: "/etc/s3rch/startup-slugs.json" };
  for (const text of ["{", "[]", JSON.stringify(["hyperme.sh"]), JSON.stringify(["example", "example"]),
    JSON.stringify(["example", "Hyperme.sh"]), JSON.stringify(["example", "hyperme.sh", ""])]) {
    assert.throws(() => readStartupOrganizationSlugs(env, () => text));
  }
  assert.throws(() => readStartupOrganizationSlugs({ S3RCH_STARTUP_ORGANIZATION_SLUGS_PATH: "relative" }, () => ""));
  assert.throws(() => readStartupOrganizationSlugs(env, () => { throw Error("missing"); }));
});