import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolvePublicationDigest } from "./publish-immutable-sha.mjs";

const built = `sha256:${"ab".repeat(32)}`;
const remote = `sha256:${"cd".repeat(32)}`;

describe("publish immutable sha", () => {
  it("falls back to BUILT_DIGEST when IMAGE_DIGEST is empty", () => {
    assert.equal(resolvePublicationDigest("", built), built);
    assert.equal(resolvePublicationDigest("   ", built), built);
    assert.equal(resolvePublicationDigest(undefined, built), built);
  });

  it("prefers a nonempty IMAGE_DIGEST when skip-build reused the remote tag", () => {
    assert.equal(resolvePublicationDigest(remote, built), remote);
  });
});