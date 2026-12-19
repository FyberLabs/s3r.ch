/**
 * Decide whether X.Y.Z may be pushed.
 * An existing tag is reused when its version label matches. It is never replaced.
 */

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const SHA = /^[a-f0-9]{40}$/;

/**
 * @param {{ digest?: string, versionLabel?: string } | null | undefined} existing
 * @param {string} version
 * @returns {{ action: "push" } | { action: "reuse", digest: string }}
 */
export function versionTagPlan(existing, version) {
  if (existing == null) return { action: "push" };
  const digest = String(existing.digest ?? "").trim();
  const label = String(existing.versionLabel ?? "").trim();
  if (!DIGEST.test(digest)) {
    throw new Error("published version tag is missing a sha256 digest");
  }
  if (label !== version) {
    throw new Error(`refusing to replace ${version}; published tag is ${label || "unlabeled"}`);
  }
  return { action: "reuse", digest };
}

/**
 * Immutable retag of sha-<commit> to vX.Y.Z: reuse when digest and revision match.
 * The OCI version label may still reflect package.json from the merge build.
 *
 * @param {{ digest?: string, revision?: string } | null | undefined} existing
 * @param {string} sourceDigest
 * @param {string} sourceRevision
 */
export function retagVersionTagPlan(existing, sourceDigest, sourceRevision) {
  if (!DIGEST.test(String(sourceDigest ?? "").trim())) {
    throw new Error("source digest is missing a sha256 digest");
  }
  if (!SHA.test(String(sourceRevision ?? "").trim())) {
    throw new Error("source revision must be a full git commit");
  }
  if (existing == null) return { action: "push" };
  const digest = String(existing.digest ?? "").trim();
  if (!DIGEST.test(digest)) {
    throw new Error("published version tag is missing a sha256 digest");
  }
  if (digest !== sourceDigest) {
    throw new Error("refusing to replace version tag with a different manifest");
  }
  const revision = String(existing.revision ?? "").trim();
  if (revision && revision !== sourceRevision) {
    throw new Error("refusing to replace version tag with a different revision");
  }
  return { action: "reuse", digest };
}
