/**
 * Publish IMAGE:vX.Y.Z from the immutable sha-<revision> tag for this commit.
 * Refuses to replace an existing version tag that points at a different manifest.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import {
  createRegistryTag,
  immutableShaTag,
  preflightImmutableShaTag,
  remoteImageRevision,
  remoteManifestDigest,
  scheduleLocalTagCleanup,
} from "./container-registry.mjs";
import { fetchTagRelease, imageForRepository } from "./ghcr-image-version.mjs";
import { retagVersionTagPlan } from "./version-tag-plan.mjs";

const STABLE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function output(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const line = `${name}=${value}\n`;
  if (file) fs.appendFileSync(file, line);
  else process.stdout.write(line);
}

function mirrorVersionTagToAcr(acr, versionTag, digest, ghcrImage) {
  if (!acr) return;
  execFileSync("/usr/bin/docker", [
    "buildx",
    "imagetools",
    "create",
    "--prefer-index=false",
    "--tag",
    `${acr}:${versionTag}`,
    `${ghcrImage}@${digest}`,
  ], { stdio: "inherit" });
  const acrVersion = remoteManifestDigest(`${acr}:${versionTag}`);
  if (acrVersion !== digest) throw new Error("ACR version tag disagrees with GHCR");
}

const image = process.env.IMAGE ?? "";
const versionTag = process.env.VERSION_TAG ?? "";
const acr = process.env.ACR_IMAGE ?? "";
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

const cleanup = scheduleLocalTagCleanup(["s3rch:release", "s3rch:published", `${image}:${versionTag}`]);

try {
  try {
    await fetchTagRelease(image, versionTag, { githubToken, actor });
  } catch (error) {
    console.error(error.message);
    console.error("Refusing to publish because the existing version tag could not be read.");
    process.exit(1);
  }

  const { digest: sourceDigest } = preflightImmutableShaTag(image, revision);

  const versionRef = `${image}:${versionTag}`;
  const existingDigest = remoteManifestDigest(versionRef, { optional: true });
  const existingRevision = existingDigest ? remoteImageRevision(versionRef) : null;
  const plan = retagVersionTagPlan(
    existingDigest ? { digest: existingDigest, revision: existingRevision } : null,
    sourceDigest,
    revision,
  );

  if (plan.action === "reuse") {
    if (plan.digest !== sourceDigest) {
      console.error(`Published ${versionTag} disagrees with ${immutableShaTag(revision)}.`);
      process.exit(1);
    }
    console.log(`Reusing ${image}:${versionTag}@${plan.digest}.`);
    mirrorVersionTagToAcr(acr, versionTag, plan.digest, image);
    output("digest", plan.digest);
    output("reused", "yes");
    process.exit(0);
  }

  createRegistryTag(image, versionTag, sourceDigest);
  const publishedDigest = remoteManifestDigest(versionRef);
  if (publishedDigest !== sourceDigest) {
    console.error(`${versionTag} did not publish the immutable candidate digest.`);
    process.exit(1);
  }
  if (remoteImageRevision(versionRef) !== revision) {
    console.error(`${versionTag} revision label does not match the tagged commit.`);
    process.exit(1);
  }
  console.log(`Published ${image}:${versionTag}@${publishedDigest} from ${immutableShaTag(revision)}`);
  mirrorVersionTagToAcr(acr, versionTag, publishedDigest, image);
  output("digest", publishedDigest);
  output("reused", "no");
} finally {
  cleanup();
}