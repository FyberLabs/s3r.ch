#!/usr/bin/env bash
# Boot a local image with no Panopticon settings.
# GET /api/health must return 200, and packages required outside Next.js
# (including viem) must resolve inside the image.
set -euo pipefail

image="${1:?usage: scripts/smoke-image.sh <image>}"
port="${SMOKE_PORT:-3921}"
name="s3rch-smoke-$$"
root="$(cd "$(dirname "$0")/.." && pwd)"
secret="smoke-only-identity-session-secret-0123456789"

cleanup() {
  docker rm -fv "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

user="$(docker image inspect --format '{{.Config.User}}' "$image")"
if [ "$user" != "nextjs" ]; then
  echo "image user is ${user}, expected nextjs" >&2
  exit 1
fi

uid="$(docker run --rm --entrypoint id "$image" -u | tr -d '\r')"
printf '%s\n' "$uid"
if [ "$uid" != "1001" ]; then
  echo "expected uid 1001, got ${uid}" >&2
  exit 1
fi

mapfile -t packages < <(node "$root/scripts/startup-packages.mjs")
if [ "${#packages[@]}" -eq 0 ]; then
  echo "startup package list is empty" >&2
  exit 1
fi
printf '%s\n' "${packages[@]}" | grep -qx 'viem'
printf '%s\n' "${packages[@]}" | grep -qx 'gun'

for pkg in "${packages[@]}"; do
  if ! printf '%s' "$pkg" | grep -Eq '^(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$'; then
    echo "refusing package name ${pkg}" >&2
    exit 1
  fi
  docker run --rm --entrypoint node "$image" -e "require.resolve('${pkg}')" >/dev/null
  echo "present ${pkg}"
done

# Exercise the verifier in the final image, using a disposable identity.
docker run --rm --network none --entrypoint node "$image" --input-type=module -e '
  import sea from "gun/sea.js";
  (async () => {
    const pair = await sea.pair();
    if (!pair) throw Error("SEA runtime cannot generate a key");
    const proof = await sea.sign("image-smoke", pair);
    if (!proof || await sea.verify(proof, pair.pub) !== "image-smoke") throw Error("SEA signature round trip failed");
  })().catch(error => { console.error(error); process.exitCode = 1; });'

docker run --rm --network none --entrypoint node "$image" --input-type=module -e '
  import assert from "node:assert/strict";
  import { spawnSync } from "node:child_process";
  for (const [entry, refusal] of [
    ["s3rch-visor-forum-reporter", "Visor forum reporter configuration unavailable."],
    ["s3rch-squad-agent", "Squad agent request unavailable. Check configuration and Plane task status."],
  ]) {
    const run = spawnSync(process.execPath, ["/app/forum-agent/" + entry + ".mjs"], { encoding: "utf8", timeout: 5000 });
    assert.ifError(run.error);
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.stdout, "");
    assert.ok(run.stderr.split("\n").includes(refusal), run.stderr);
  }'

docker run -d --name "$name" -p "127.0.0.1:${port}:8080" \
  -e "S3RCH_SESSION_SIGNING_KEY=${secret}" \
  "$image" >/dev/null

# The image must not carry Panopticon configuration.
docker exec "$name" node -e 'const keys=Object.keys(process.env).filter((key)=>key.startsWith("PANOPTICON_")); if (keys.length) { console.error(keys.join(" ")); process.exit(1); }'

web_ready=false
for _ in $(seq 1 40); do
  if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" != "true" ]; then
    echo "container exited before health" >&2
    docker logs "$name" || true
    exit 1
  fi
  if body="$(curl --max-time 5 -fsS "http://127.0.0.1:${port}/api/health" 2>/dev/null)"; then
    printf '%s\n' "$body"
    printf '%s\n' "$body" | grep -Fq '"status":"ok"'
    printf '%s\n' "$body" | grep -Fq '"panopticon":{"status":"not-configured"'
    printf '%s\n' "$body" | grep -Fq '"gun":{"status":"external"'
    web_ready=true
    break
  fi
  sleep 2
done

if [[ "$web_ready" != true ]]; then
  echo "GET /api/health did not return 200" >&2
  docker logs "$name" || true
  exit 1
fi

docker exec "$name" node -e 'const fs = require("node:fs"); if (fs.existsSync(process.env.GUN_FILE) || fs.existsSync(process.env.GUN_SNAPSHOT)) throw Error("web process created peer storage")'

docker exec "$name" node -e 'const fs = require("node:fs"); const path = "/app/migrations/001_forum_owner_chain_floor.sql";
  if (!fs.existsSync(path)) throw Error("forum owner-chain migrations missing from image");'

node "$root/scripts/check-legal-routes.mjs" "http://127.0.0.1:${port}"

# TEST starts this same image with a command override and its baked-in revision.
cleanup
docker run -d --name "$name" -p "127.0.0.1:${port}:8080" "$image" node /app/seed-peer.cjs >/dev/null
revision="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")"
for _ in $(seq 1 40); do
  if [[ "$(docker inspect -f '{{.State.Running}}' "$name")" != true ]]; then break; fi
  if body="$(curl --max-time 5 -fsS "http://127.0.0.1:${port}/api/version" 2>/dev/null)"; then
    node -e 'const assert = require("node:assert/strict"); const [body, revision] = process.argv.slice(1);
      assert.deepEqual(JSON.parse(body), { revision: revision || null });' "$body" "$revision"
    echo "Web and standalone peer image smoke passed"
    exit 0
  fi
  sleep 2
done
echo "Standalone peer failed its revision check" >&2
docker logs "$name" || true
exit 1
