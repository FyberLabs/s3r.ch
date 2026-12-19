/**
 * Verify or publish ghcr.io image tag sha-<GITHUB_SHA> for the built digest.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import {
  immutableShaTag,
  localImageConfigId,
  scheduleLocalTagCleanup,
  remoteManifestDigest,
} from "./container-registry.mjs";
import { imageForRepository } from "./ghcr-image-version.mjs";

const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** Prefer a nonempty resolved digest; GitHub Actions may set IMAGE_DIGEST to an empty string. */
export function resolvePublicationDigest(imageDigest, builtDigest) {
  return String(imageDigest ?? "").trim() || String(builtDigest ?? "").trim();
}

function output(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const line = `${name}=${value}\n`;
  if (file) fs.appendFileSync(file, line);
  else process.stdout.write(line);
}

function main() {
  const image = process.env.IMAGE ?? "";
  const digest = resolvePublicationDigest(process.env.IMAGE_DIGEST, process.env.BUILT_DIGEST);
  const localTag = process.env.LOCAL_TAG ?? "";
  const expected = imageForRepository(process.env.GITHUB_REPOSITORY);
  const revision = process.env.GITHUB_SHA ?? "";
  const shaTag = immutableShaTag(revision);
  const pushedTag = `${image}:${shaTag}`;

  if (!expected || image !== expected || !/^[a-f0-9]{40}$/.test(revision) || !DIGEST.test(digest)) {
    console.error("IMAGE, GITHUB_SHA, and a sha256 digest are required.");
    process.exit(1);
  }

  const cleanup = scheduleLocalTagCleanup(["s3rch:release", "s3rch:published", pushedTag]);

  try {
    const existing = remoteManifestDigest(pushedTag, { optional: true });
    if (existing) {
      if (existing !== digest) throw new Error(`immutable tag ${shaTag} already points at a different manifest`);
      console.log(`Reusing existing ${pushedTag}@${existing}`);
    } else {
      if (!localTag) {
        console.error("LOCAL_TAG is required to publish a missing immutable sha tag.");
        process.exit(1);
      }
      localImageConfigId(localTag);
      execFileSync("/usr/bin/docker", ["tag", localTag, pushedTag], { stdio: "inherit" });
      execFileSync("/usr/bin/docker", ["push", pushedTag], { stdio: "inherit" });
      const published = remoteManifestDigest(pushedTag);
      if (published !== digest) throw new Error(`push of ${pushedTag} returned ${published}, expected ${digest}`);
      console.log(`Published ${pushedTag}@${digest}`);
    }

    output("tag", shaTag);
    output("digest", digest);
  } finally {
    cleanup();
  }
}

if (import.meta.main) main();