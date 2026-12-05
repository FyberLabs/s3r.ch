import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { loadSquadAcceptanceCredentials } from "../scripts/fixtures/squad-acceptance-credentials";

const synthetic = { identities: [], entropy: "synthetic" };

function privateDirectory(t: TestContext) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "squad-acceptance-credentials-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("publishes private fixture credentials once and reloads them on restart", { skip: !process.getuid }, (t) => {
  const directory = privateDirectory(t);
  assert.deepEqual(loadSquadAcceptanceCredentials(directory, () => synthetic), { directory, credentials: synthetic, fresh: true });
  assert.deepEqual(readdirSync(directory), ["credentials.json"]);
  assert.equal(statSync(join(directory, "credentials.json")).mode & 0o777, 0o600);
  assert.deepEqual(loadSquadAcceptanceCredentials(directory, () => assert.fail("must reuse credentials")),
    { directory, credentials: synthetic, fresh: false });
});

test("an initializer preserves credentials published after its initial lookup", { skip: !process.getuid }, (t) => {
  const directory = privateDirectory(t);
  assert.throws(() => loadSquadAcceptanceCredentials(directory, () => {
    writeFileSync(join(directory, "credentials.json"), JSON.stringify(synthetic), { mode: 0o600, flag: "wx" });
    return { ...synthetic, entropy: "replacement" };
  }), { code: "EEXIST" });
  assert.deepEqual(readdirSync(directory), ["credentials.json"]);
  assert.deepEqual(loadSquadAcceptanceCredentials(directory, () => assert.fail("must reuse credentials")),
    { directory, credentials: synthetic, fresh: false });
});

test("refuses a state directory nested below the system temporary directory", { skip: !process.getuid }, (t) => {
  const nested = join(privateDirectory(t), "nested-state");
  assert.throws(() => loadSquadAcceptanceCredentials(nested, () => assert.fail("must not create credentials")),
    /must be a named child of the system temporary directory/);
});

test("refuses missing credentials beside an existing database and never follows a credential symlink", { skip: !process.getuid }, (t) => {
  const directory = privateDirectory(t);
  writeFileSync(join(directory, "squad.sqlite"), "");
  assert.throws(() => loadSquadAcceptanceCredentials(directory, () => assert.fail("must not recreate credentials")),
    /Missing synthetic credentials/);

  writeFileSync(join(directory, "alternate.json"), JSON.stringify(synthetic), { mode: 0o600 });
  symlinkSync("alternate.json", join(directory, "credentials.json"));
  assert.throws(() => loadSquadAcceptanceCredentials(directory, () => assert.fail("must not follow or replace a link")),
    { code: "ELOOP" });
});
