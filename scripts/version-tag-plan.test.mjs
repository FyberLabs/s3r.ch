import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { retagVersionTagPlan, versionTagPlan } from "./version-tag-plan.mjs";

const DIGEST = `sha256:${"ab".repeat(32)}`;
const REVISION = "a".repeat(40);
const OTHER_REVISION = "b".repeat(40);

describe("version tag plan", () => {
  it("pushes when the version tag is absent", () => {
    assert.deepEqual(versionTagPlan(null, "1.2.4"), { action: "push" });
    assert.deepEqual(versionTagPlan(undefined, "1.2.4"), { action: "push" });
  });

  it("reuses a published tag with the same version label", () => {
    assert.deepEqual(versionTagPlan({ digest: DIGEST, versionLabel: "1.2.4" }, "1.2.4"), {
      action: "reuse",
      digest: DIGEST,
    });
  });

  it("refuses to replace a tag that has a different or missing label", () => {
    assert.throws(() => versionTagPlan({ digest: DIGEST, versionLabel: "1.2.3" }, "1.2.4"), /refusing to replace/);
    assert.throws(() => versionTagPlan({ digest: DIGEST, versionLabel: "" }, "1.2.4"), /unlabeled/);
    assert.throws(() => versionTagPlan({ digest: "sha256:nope", versionLabel: "1.2.4" }, "1.2.4"), /digest/);
  });
});

describe("retag version tag plan", () => {
  it("pushes when the version tag is absent", () => {
    assert.deepEqual(retagVersionTagPlan(null, DIGEST, REVISION), { action: "push" });
  });

  it("reuses when digest and revision match the immutable sha source", () => {
    assert.deepEqual(
      retagVersionTagPlan({ digest: DIGEST, revision: REVISION }, DIGEST, REVISION),
      { action: "reuse", digest: DIGEST },
    );
    assert.deepEqual(
      retagVersionTagPlan({ digest: DIGEST }, DIGEST, REVISION),
      { action: "reuse", digest: DIGEST },
    );
  });

  it("allows a mismatched OCI version label when digest and revision agree", () => {
    assert.deepEqual(
      retagVersionTagPlan({ digest: DIGEST, revision: REVISION }, DIGEST, REVISION),
      { action: "reuse", digest: DIGEST },
    );
  });

  it("refuses digest or revision drift", () => {
    const otherDigest = `sha256:${"cd".repeat(32)}`;
    assert.throws(
      () => retagVersionTagPlan({ digest: otherDigest, revision: REVISION }, DIGEST, REVISION),
      /different manifest/,
    );
    assert.throws(
      () => retagVersionTagPlan({ digest: DIGEST, revision: OTHER_REVISION }, DIGEST, REVISION),
      /different revision/,
    );
  });
});
