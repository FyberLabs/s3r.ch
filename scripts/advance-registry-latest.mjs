/**
 * Point :latest at the immutable sha-<revision> tag when this run owns the branch tip.
 */
import fs from "node:fs";
import {
  ancestorOrEqual,
  createRegistryTag,
  defaultBranchTipIsCurrent,
  preflightImmutableShaTag,
  remoteImageRevision,
  remoteManifestDigest,
  scheduleLocalTagCleanup,
} from "./container-registry.mjs";
import { imageForRepository } from "./ghcr-image-version.mjs";

function output(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const line = `${name}=${value}\n`;
  if (file) fs.appendFileSync(file, line);
  else process.stdout.write(line);
}

const image = process.env.IMAGE ?? "";
const acr = process.env.ACR_IMAGE ?? "";
const expected = imageForRepository(process.env.GITHUB_REPOSITORY);
const revision = process.env.GITHUB_SHA ?? "";

if (!expected || image !== expected || !revision) {
  console.error("IMAGE and GITHUB_REPOSITORY must identify this publisher.");
  process.exit(1);
}

const cleanup = scheduleLocalTagCleanup(["s3rch:release", "s3rch:published"]);

try {
  const { tag: shaTag, digest } = preflightImmutableShaTag(image, revision);
  if (acr) {
    const acrSha = remoteManifestDigest(`${acr}:${shaTag}`, { optional: true });
    if (!acrSha) createRegistryTag(acr, shaTag, digest, { sourceImage: image });
    else if (acrSha !== digest) throw new Error(`ACR ${shaTag} disagrees with GHCR`);
  }

  function advanceLatest(targetImage, sourceImage) {
    const latestRef = `${targetImage}:latest`;
    let currentRevision = null;
    try {
      currentRevision = remoteImageRevision(latestRef, { optional: true });
    } catch (error) {
      if (!/missing|not found|manifest unknown/i.test(String(error.message))) throw error;
    }
    if (currentRevision && currentRevision !== revision && ancestorOrEqual(revision, currentRevision)) {
      console.log(`A newer merge already owns ${latestRef}.`);
      return "skipped";
    }
    createRegistryTag(targetImage, "latest", digest, { sourceImage });
    const actual = remoteManifestDigest(latestRef);
    if (actual !== digest) throw new Error(`${latestRef} does not match ${shaTag}`);
    return "moved";
  }

  if (!defaultBranchTipIsCurrent()) {
    console.log("Refusing to move :latest because this revision is not the default-branch tip.");
    output("latest", "skipped");
    process.exit(0);
  }

  const ghcr = advanceLatest(image, image);
  output("latest", ghcr);
  output("digest", digest);

  if (acr) {
    const acrResult = advanceLatest(acr, image);
    if (acrResult === "moved") {
      const ghcrLatest = remoteManifestDigest(`${image}:latest`);
      const acrLatest = remoteManifestDigest(`${acr}:latest`);
      if (ghcrLatest !== acrLatest) throw new Error("GHCR and ACR latest disagree after the update");
    }
  }
} finally {
  cleanup();
}