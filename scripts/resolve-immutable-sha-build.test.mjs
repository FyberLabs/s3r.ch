import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planImmutableShaBuild } from "./container-registry.mjs";

const revision = "a".repeat(40);
const digest = `sha256:${"ab".repeat(32)}`;
const image = "ghcr.io/fyberlabs/s3r.ch";
const imageJson = {
  "linux/amd64": {
    config: { Labels: { "org.opencontainers.image.revision": revision } },
  },
};

describe("resolve immutable sha build", () => {
  it("skips the build when the immutable tag is already published for this revision", () => {
    const run = (name, args) => {
      if (args.includes("{{json .Manifest}}")) return JSON.stringify({ digest });
      if (args.includes("{{json .Image}}")) return JSON.stringify(imageJson);
      throw new Error(`unexpected ${args.join(" ")}`);
    };
    assert.deepEqual(planImmutableShaBuild(image, revision, { run }), {
      skipBuild: true,
      tag: `sha-${revision}`,
      digest,
    });
  });

  it("requires a build when the immutable tag is missing", () => {
    const run = (name, args) => {
      if (args.includes("{{json .Manifest}}")) {
        throw Object.assign(new Error("missing"), { stderr: "manifest unknown" });
      }
      throw new Error(`unexpected ${args.join(" ")}`);
    };
    assert.deepEqual(planImmutableShaBuild(image, revision, { run }), {
      skipBuild: false,
      tag: `sha-${revision}`,
    });
  });
});