import { execFileSync } from "node:child_process";

const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const NOT_FOUND = /(?:not found|manifest unknown|manifest_unknown)\s*$/i;

export function immutableShaTag(revision) {
  const value = String(revision ?? "").trim();
  if (!SHA.test(value)) throw new Error("expected a 40-character git revision");
  return `sha-${value}`;
}

export function runCommand(name, args, run = defaultRun) {
  return run(name, args);
}

function defaultRun(name, args) {
  return execFileSync(name, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
  });
}

export function registerLocalTagCleanup(tags, run = defaultRun) {
  const names = [...new Set(tags.filter(Boolean))];
  for (const tag of names) {
    try {
      run("docker", ["image", "rm", "-f", tag]);
    } catch {
      // Best-effort cleanup before pull/tag/push steps that may fail later.
    }
  }
}

export function parseRemoteManifestJson(rawStdout) {
  return JSON.parse(String(rawStdout ?? ""));
}

export function parseRemoteManifestConfigDigest(rawStdout) {
  const doc = parseRemoteManifestJson(rawStdout);
  if (Array.isArray(doc?.manifests)) {
    throw new Error("config digest lookup requires a single-platform manifest");
  }
  const digest = doc?.config?.digest;
  if (!digest || !DIGEST.test(digest)) throw new Error("malformed or missing config.digest");
  return digest;
}

export function remoteConfigDigest(ref, { optional = false, run = defaultRun } = {}) {
  let raw;
  try {
    raw = run("docker", ["buildx", "imagetools", "inspect", "--raw", ref]);
  } catch (error) {
    const stderr = String(error.stderr ?? error.message ?? "").trim();
    if (optional && NOT_FOUND.test(stderr)) return null;
    throw error;
  }
  return configDigestFromManifestTree(ref, parseRemoteManifestJson(raw), run);
}

function configDigestFromManifestTree(ref, doc, run) {
  if (doc == null) {
    const raw = run("docker", ["buildx", "imagetools", "inspect", "--raw", ref]);
    return configDigestFromManifestTree(ref, parseRemoteManifestJson(raw), run);
  }
  if (Array.isArray(doc?.manifests)) {
    const hit = doc.manifests.find(
      (item) => item.platform?.os === "linux" && item.platform?.architecture === "amd64",
    );
    if (!hit?.digest) throw new Error(`linux/amd64 manifest is missing for ${ref}`);
    return configDigestFromManifestTree(`${splitRepo(ref)}@${hit.digest}`, null, run);
  }
  const digest = doc?.config?.digest;
  if (!digest || !DIGEST.test(digest)) throw new Error(`malformed or missing config.digest for ${ref}`);
  return digest;
}

function splitRepo(ref) {
  const at = ref.indexOf("@");
  if (at === -1) return ref.split(":")[0];
  return ref.slice(0, at);
}

export function remoteManifestDigest(ref, { optional = false, run = defaultRun } = {}) {
  let result;
  try {
    result = run("docker", ["buildx", "imagetools", "inspect", ref, "--format", "{{json .Manifest}}"]);
  } catch (error) {
    const stderr = String(error.stderr ?? error.message ?? "").trim();
    if (optional && NOT_FOUND.test(stderr)) return null;
    throw error;
  }
  const digest = JSON.parse(result).digest;
  if (!DIGEST.test(digest)) throw new Error(`Registry returned an invalid digest for ${ref}`);
  return digest;
}

export function localImageConfigId(image, run = defaultRun) {
  const id = run("docker", ["image", "inspect", "--format", "{{.Id}}", image]).trim();
  if (!id) throw new Error(`local image ${image} is missing`);
  return id;
}

export function imageRevisionFromConfig(config, run = defaultRun) {
  let raw;
  try {
    raw = run("docker", ["buildx", "imagetools", "inspect", "--raw", config]);
  } catch (error) {
    throw new Error(`config blob ${config} is not readable: ${error.message}`);
  }
  const parsed = parseRemoteManifestJson(raw);
  const labels = parsed?.config?.Labels ?? parsed?.Labels ?? {};
  const revision = String(labels["org.opencontainers.image.revision"] ?? "").trim();
  if (!SHA.test(revision)) throw new Error(`image revision label is missing on ${config}`);
  return revision;
}

export function remoteImageRevision(ref, options = {}) {
  const config = remoteConfigDigest(ref, options);
  if (!config) return null;
  return imageRevisionFromConfig(config, options.run);
}

export function createRegistryTag(image, tag, digest, run = defaultRun) {
  run("docker", [
    "buildx",
    "imagetools",
    "create",
    "--prefer-index=false",
    "--tag",
    `${image}:${tag}`,
    `${image}@${digest}`,
  ]);
  const actual = remoteManifestDigest(`${image}:${tag}`, { run });
  if (actual !== digest) throw new Error(`tag ${image}:${tag} changed the manifest digest`);
  return actual;
}

export function preflightImmutableShaTag(image, revision, run = defaultRun) {
  const tag = immutableShaTag(revision);
  const ref = `${image}:${tag}`;
  const digest = remoteManifestDigest(ref, { run });
  if (!digest) throw new Error(`immutable tag ${ref} is not published yet`);
  const revisionOnImage = remoteImageRevision(ref, { run });
  if (revisionOnImage !== revision) {
    throw new Error(`immutable tag ${ref} points at ${revisionOnImage}, expected ${revision}`);
  }
  return { tag, digest };
}

export function defaultBranchTipIsCurrent(run = defaultRun, branch = "master") {
  run("/usr/bin/git", ["fetch", "--no-tags", "origin", branch]);
  const head = run("/usr/bin/git", ["rev-parse", `origin/${branch}`]).trim();
  const current = String(process.env.GITHUB_SHA ?? "").trim();
  if (!SHA.test(current)) throw new Error("GITHUB_SHA must be a full commit SHA");
  return head === current;
}

export function ancestorOrEqual(older, newer, run = defaultRun) {
  try {
    run("/usr/bin/git", ["merge-base", "--is-ancestor", older, newer]);
    return true;
  } catch {
    return false;
  }
}