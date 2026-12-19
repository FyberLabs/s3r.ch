/**
 * Decide whether master merge publication must rebuild the candidate image.
 */
import fs from "node:fs";
import { planImmutableShaBuild } from "./container-registry.mjs";
import { imageForRepository } from "./ghcr-image-version.mjs";

function output(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const line = `${name}=${value}\n`;
  if (file) fs.appendFileSync(file, line);
  else process.stdout.write(line);
}

const image = process.env.IMAGE ?? "";
const expected = imageForRepository(process.env.GITHUB_REPOSITORY);
const revision = process.env.GITHUB_SHA ?? "";

if (!expected || image !== expected || !/^[a-f0-9]{40}$/.test(revision)) {
  console.error("IMAGE, GITHUB_SHA, and GITHUB_REPOSITORY are required.");
  process.exit(1);
}

const plan = planImmutableShaBuild(image, revision);
if (plan.skipBuild) {
  console.log(`Reusing published ${image}:${plan.tag}@${plan.digest}; skipping local build.`);
  output("digest", plan.digest);
  output("skip_build", "true");
} else {
  output("skip_build", "false");
}