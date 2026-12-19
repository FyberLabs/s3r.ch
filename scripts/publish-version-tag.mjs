/**
 * Publish IMAGE:vX.Y.Z from the immutable sha-<revision> tag for this commit.
 * Refuses to replace an existing version label on the registry.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import {
  createRegistryTag,
  immutableShaTag,
  preflightImmutableShaTag,
  registerLocalTagCleanup,
  remoteManifestDigest,
} from "./container-registry.mjs";
import { fetchTagRelease, imageForRepository } from "./ghcr-image-version.mjs";
import { versionTagPlan } from "./version-tag-plan.mjs";

const STABLE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function output(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const line = `${name}=${value}\n`;
  if (file) fs.appendFileSync(file, line);
  else process.stdout.write(line);
}

const image = process.env.IMAGE ?? "";
const versionTag = process.env.VERSION_TAG ?? "";
const expected = imageForRepository(process.env.GITHUB_REPOSITORY);
const revision = process.env.GITHUB_SHA ?? "";
const githubToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
const actor = process.env.GITHUB_ACTOR || "";

if (!expected || image !== expected || !STABLE.test(versionTag) || !/^[a-f0-9]{40}$/.test(revision)) {
  console.error("IMAGE, VERSION_TAG, GITHUB_SHA, and GITHUB_REPOSITORY are required.");
  process.exit(1);
}
if (!githubToken) {
  console.error("GH_TOKEN is required so an existing private tag is not treated as missing.");
  process.exit(1);
}

registerLocalTagCleanup(["s3rch:release", "s3rch:published", `${image}:${versionTag}`]);

const version = versionTag.slice(1);
let existing;
try {
  existing = await fetchTagRelease(image, versionTag, { githubToken, actor });
} catch (error) {
  console.error(error.message);
  console.error("Refusing to publish because the existing version tag could not be read.");
  process.exit(1);
}

let plan;
try {
  plan = versionTagPlan(existing, version);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const { digest: sourceDigest } = preflightImmutableShaTag(image, revision);

if (plan.action === "reuse") {
  if (plan.digest !== sourceDigest) {
    console.error(`Published ${versionTag} disagrees with ${immutableShaTag(revision)}.`);
    process.exit(1);
  }
  console.log(`Reusing ${image}:${versionTag}@${plan.digest}.`);
  output("digest", plan.digest);
  output("reused", "yes");
  process.exit(0);
}

createRegistryTag(image, versionTag, sourceDigest);
let published;
try {
  published = await fetchTagRelease(image, versionTag, { githubToken, actor });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const pushed = versionTagPlan(published, version);
if (pushed.action !== "reuse" || pushed.digest !== sourceDigest) {
  console.error(`${versionTag} did not publish the immutable candidate digest.`);
  process.exit(1);
}
console.log(`Published ${image}:${versionTag}@${pushed.digest} from ${immutableShaTag(revision)}`);
output("digest", pushed.digest);
output("reused", "no");

const acr = process.env.ACR_IMAGE ?? "";
if (acr) {
  execFileSync("/usr/bin/docker", [
    "buildx",
    "imagetools",
    "create",
    "--prefer-index=false",
    "--tag",
    `${acr}:${versionTag}`,
    `${image}@${pushed.digest}`,
  ], { stdio: "inherit" });
  const acrVersion = remoteManifestDigest(`${acr}:${versionTag}`);
  if (acrVersion !== pushed.digest) throw new Error("ACR version tag disagrees with GHCR");
}