import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createRegistryTag,
  immutableShaTag,
  parseRemoteManifestConfigDigest,
  remoteConfigDigest,
  remoteImageRevision,
  remoteManifestDigest,
  registerLocalTagCleanup,
  revisionFromImageConfig,
  scheduleLocalTagCleanup,
} from "./container-registry.mjs";

const revision = "a".repeat(40);
const configDigest = "sha256:" + "cd".repeat(32);
const rawSingle = JSON.stringify({
  schemaVersion: 2,
  mediaType: "application/vnd.oci.image.manifest.v1+json",
  config: { digest: configDigest, size: 12 },
  layers: [],
});
const rawIndex = JSON.stringify({
  manifests: [
    {
      digest: "sha256:" + "ee".repeat(32),
      platform: { os: "linux", architecture: "amd64" },
    },
  ],
});
const rawConfig = JSON.stringify({
  config: { Labels: { "org.opencontainers.image.revision": revision } },
});

describe("container-registry", () => {
  it("names immutable tags from the git revision", () => {
    assert.equal(immutableShaTag(revision), `sha-${revision}`);
    assert.throws(() => immutableShaTag("short"));
  });

  it("parses config.digest from raw OCI manifest JSON", () => {
    assert.equal(parseRemoteManifestConfigDigest(rawSingle), configDigest);
    assert.throws(() => parseRemoteManifestConfigDigest("{}"));
  });

  it("reads remote config digests and refuses malformed registry output", () => {
    const calls = [];
    const run = (name, args) => {
      calls.push([name, ...args]);
      if (args.includes("--raw")) {
        const ref = args.at(-1);
        if (String(ref).includes("index")) return rawIndex;
        if (String(ref).includes("child")) return rawSingle;
        if (String(ref).includes("cfg")) return rawConfig;
        return rawSingle;
      }
      throw new Error(`unexpected ${args.join(" ")}`);
    };
    assert.equal(remoteConfigDigest("ghcr.io/fyberlabs/s3r.ch:child", { run }), configDigest);
    assert.equal(remoteConfigDigest("ghcr.io/fyberlabs/s3r.ch:index", { run }).length, 71);
    const manifestDigest = `sha256:${"ab".repeat(32)}`;
    const runManifest = (name, args) => {
      if (args.includes("{{json .Manifest}}")) return JSON.stringify({ digest: manifestDigest });
      return run(name, args);
    };
    assert.throws(() => remoteManifestDigest("ghcr.io/fyberlabs/s3r.ch:bad", {
      run: () => { throw Object.assign(new Error("denied"), { stderr: "403 denied" }); },
    }));
    assert.equal(remoteManifestDigest("ghcr.io/fyberlabs/s3r.ch:missing", {
      optional: true,
      run: () => { throw Object.assign(new Error("missing"), { stderr: "manifest unknown" }); },
    }), null);
    assert.equal(remoteManifestDigest("ghcr.io/fyberlabs/s3r.ch:single", { run: runManifest }), manifestDigest);
    assert.ok(calls.some((entry) => entry.includes("--raw")));
  });

  it("removes local tags immediately when asked", () => {
    const removed = [];
    registerLocalTagCleanup(["s3rch:release"], (name, args) => {
      removed.push(args.join(" "));
    });
    assert.deepEqual(removed, ["image rm -f s3rch:release"]);
  });

  it("defers local docker cleanup until the returned function runs", () => {
    const removed = [];
    const cleanup = scheduleLocalTagCleanup(["s3rch:release"], (name, args) => {
      removed.push(args.join(" "));
    });
    assert.deepEqual(removed, []);
    cleanup();
    assert.deepEqual(removed, ["image rm -f s3rch:release"]);
    cleanup();
    assert.deepEqual(removed, ["image rm -f s3rch:release"]);
  });

  it("reads revision labels from imagetools Image metadata", () => {
    const imageJson = {
      "linux/amd64": {
        config: { Labels: { "org.opencontainers.image.revision": revision } },
      },
    };
    assert.equal(revisionFromImageConfig(imageJson), revision);
    const run = (name, args) => {
      if (args.includes("{{json .Image}}")) return JSON.stringify(imageJson);
      throw new Error(`unexpected ${args.join(" ")}`);
    };
    assert.equal(
      remoteImageRevision("ghcr.io/fyberlabs/s3r.ch:sha-" + revision, { run }),
      revision,
    );
  });

  it("mirrors registry tags from an explicit GHCR source digest", () => {
    const manifestDigest = `sha256:${"ab".repeat(32)}`;
    const calls = [];
    const run = (name, args) => {
      calls.push(args);
      if (args.includes("{{json .Manifest}}")) return JSON.stringify({ digest: manifestDigest });
      return "";
    };
    createRegistryTag("example.azurecr.io/s3rch", "latest", manifestDigest, {
      sourceImage: "ghcr.io/fyberlabs/s3r.ch",
      run,
    });
    const createCall = calls.find((args) => args.includes("create"));
    assert.ok(createCall);
    assert.ok(createCall.includes(`ghcr.io/fyberlabs/s3r.ch@${manifestDigest}`));
    assert.ok(!createCall.includes(`example.azurecr.io/s3rch@${manifestDigest}`));
  });
});