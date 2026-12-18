import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const HOTFIX = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-hotfix\.(0|[1-9]\d*)$/;
const RUN = /^[1-9][0-9]*$/;
const ASSET = 'release-manifest.json';
export function releaseVersion(input) {
  const raw = String(input ?? '').trim();
  const hotfix = HOTFIX.exec(raw);
  if (hotfix) return `${hotfix[1]}.${hotfix[2]}.${hotfix[3]}-hotfix.${hotfix[4]}`;
  const version = raw.replace(/^v/, '');
  if (!VERSION.test(version) || version.trim() !== version) throw Error('Expected a full X.Y.Z or hotfix version');
  return version;
}

export function productionAliases(version, pointer, includeMinor = false) {
  const line = releaseVersion(version).split('.').slice(0, 2).join('.');
  if (pointer !== 'prod' && pointer !== line) throw Error('Pointer must be prod or the selected minor line');
  return [...new Set([...(includeMinor ? [line] : []), pointer])];
}

export function verifyManifest(manifest, { repository, image, revision, tag, channel }) {
  if (!manifest || manifest.schema !== 1 || manifest.repository !== repository ||
      manifest.image !== image || manifest.channel !== channel || manifest.tag !== tag ||
      !SHA.test(revision) || manifest.revision !== revision ||
      ('source_sha' in manifest && manifest.source_sha !== revision) ||
      !DIGEST.test(manifest.digest)) throw Error('Invalid release manifest');
  return manifest;
}

export function promotionNotes(body, promotion) {
  const marker = `run_url: ${promotion.run_url}\n`;
  if (body.includes(marker)) return body;
  const lines = ['```hypermesh-promotion', ...Object.entries(promotion).map(([key, value]) => `${key}: ${value}`), '```'];
  return `${body.trimEnd()}\n\n${lines.join('\n')}\n`;
}

function command(name, args) {
  return execFileSync(name, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 });
}

function github(path) {
  return JSON.parse(command('gh', ['api', path]));
}

function tagCommit(repository, tag) {
  let object = github(`repos/${repository}/git/ref/tags/${tag}`).object;
  for (let i = 0; object?.type === 'tag' && i < 10; i++) {
    if (!SHA.test(object.sha)) throw Error('Invalid annotated tag');
    object = github(`repos/${repository}/git/tags/${object.sha}`).object;
  }
  if (object?.type !== 'commit' || !SHA.test(object.sha)) throw Error('Expected a commit tag');
  return object.sha;
}

function requireDefaultBranchCommit(config, revision) {
  const base = encodeURIComponent(config.defaultBranch);
  const comparison = github(`repos/${config.repository}/compare/${revision}...${base}?per_page=1`);
  if (comparison.merge_base_commit?.sha !== revision || !['ahead', 'identical'].includes(comparison.status)) {
    throw Error('Version commit is outside the current default branch history');
  }
}

function artifactDigest(ref, optional = false) {
  let result;
  try {
    result = command('docker', ['buildx', 'imagetools', 'inspect', ref, '--format', '{{json .Manifest}}']);
  } catch (error) {
    if (optional && /(?:not found|manifest unknown|manifest_unknown)\s*$/i.test(String(error.stderr).trim())) return null;
    throw error;
  }
  const digest = JSON.parse(result).digest;
  if (!DIGEST.test(digest)) throw Error(`Registry returned an invalid digest for ${ref}`);
  return digest;
}

function setTag(image, tag, source, digest) {
  command('docker', ['buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', `${image}:${tag}`, `${source}@${digest}`]);
  if (artifactDigest(`${image}:${tag}`) !== digest) throw Error(`Tag ${image}:${tag} changed the manifest digest`);
}

function versionRegistryTag(version) {
  return `v${releaseVersion(version)}`;
}

function versionImageRef(image, version) {
  return `${image}:${versionRegistryTag(version)}`;
}

function manifestFromVersion(config, version, revision) {
  const tag = versionRegistryTag(version);
  const digest = artifactDigest(versionImageRef(config.image, version));
  if (!digest) throw Error('Version image is missing from GHCR');
  return verifyManifest({
    schema: 1, repository: config.repository, channel: 'prod', tag, revision, image: config.image, digest,
    ...(!config.legacyReleaseSchema && { source_sha: revision }),
  }, { repository: config.repository, image: config.image, revision, tag, channel: 'prod' });
}

export function runPromotionCommand(config) {
  try {
    main(config);
  } catch (error) {
    console.error(`Release channel operation failed: ${error.message}`);
    if (error.stderr) console.error(String(error.stderr).trim());
    process.exitCode = 1;
  }
}

function main(config) {
  const [action] = process.argv.slice(2);
  const env = process.env;
  if (env.GITHUB_REPOSITORY !== config.repository || !SHA.test(env.GITHUB_SHA)) throw Error('Unexpected repository or revision');
  if (action === 'prepare-version' || action === 'publish-version') throw Error('Manual version publication was removed; default-branch merges publish semver tags directly');
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== `refs/heads/${config.defaultBranch}`) {
    throw Error('Unexpected release workflow ref');
  }
  const version = releaseVersion(env.RELEASE_VERSION);
  const tag = versionRegistryTag(version);
  const revision = tagCommit(config.repository, tag);
  requireDefaultBranchCommit(config, revision);
  const temporary = mkdtempSync(join(tmpdir(), 'site-release-'));
  try {
    const manifest = manifestFromVersion(config, version, revision);
    if (!['plan-promotion', 'apply-promotion', 'complete-promotion'].includes(action) && (action !== 'verify-version' || !config.legacyVersionDeploy)) throw Error('Unknown release channel operation');
    const registries = [config.image, env.ACR_IMAGE];
    if (artifactDigest(versionImageRef(config.image, version)) !== manifest.digest) {
      throw Error('GHCR version tag does not match the expected digest');
    }
    if (env.ACR_IMAGE) {
      const tagged = artifactDigest(`${env.ACR_IMAGE}:${versionRegistryTag(version)}`, true);
      if (!tagged) throw Error('ACR version tag is missing; default-branch merges must publish vX.Y.Z to ACR first');
      if (tagged !== manifest.digest) throw Error('ACR version tag disagrees with the expected digest');
    }
    if (action === 'verify-version') {
      writeFileSync(join(env.RUNNER_TEMP, 'verified-version.env'),
        `VERSION=${version}\nCANDIDATE_REVISION=${revision}\nEXPECTED_DIGEST=${manifest.digest}\n`);
      return;
    }
    promote(action, config, env, registries, manifest, version);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

const PLAN_FILE = 'promotion-plan.json';
const RECORD_FILE = 'promotion-record.json';

function promotionDocument(record, filename) {
  const kind = filename === PLAN_FILE ? 'site-promotion-plan/v1' : 'site-promotion-record/v1';
  const fields = Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b, 'en')));
  return JSON.stringify({ kind, fields }) + '\n';
}

function writePromotionDocument(path, body) {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, body);
  renameSync(temp, path);
}

function readPromotionState(path, filename) {
  const bytes = readFileSync(path, 'utf8');
  const { fields } = JSON.parse(bytes);
  if (!fields || promotionDocument(fields, filename) !== bytes) throw Error('Unexpected promotion attestation document');
  return fields;
}

function promotionContext(config, env, version) {
  const pointer = env.RELEASE_POINTER || 'prod';
  const aliases = productionAliases(version, pointer, config.includeMinor);
  const runUrl = `https://github.com/${config.repository}/actions/runs/${env.GITHUB_RUN_ID}`;
  const trigger = env.GITHUB_ACTOR === 'infra-action-scheduler[bot]' ? 'weekly' : env.GITHUB_ACTOR;
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(trigger) || !RUN.test(env.GITHUB_RUN_ID) ||
      !Number.isSafeInteger(attempt) || attempt < 1) throw Error('Unexpected promotion actor or run');
  return { pointer, aliases, runUrl, trigger, attempt };
}

function requireMatchingAliases(registries, aliases, digest) {
  for (const image of registries) {
    for (const alias of aliases) {
      if (artifactDigest(`${image}:${alias}`) !== digest) throw Error('Production aliases disagree');
    }
  }
}

function promote(action, config, env, registries, manifest, version) {
  const { pointer, aliases, runUrl, trigger, attempt } = promotionContext(config, env, version);
  const planPath = join(env.RUNNER_TEMP, PLAN_FILE);
  const recordPath = join(env.RUNNER_TEMP, RECORD_FILE);

  const acr = registries[1];
  const channels = aliases.filter(alias => alias !== 'latest');
  if (action === 'plan-promotion') {
    try {
      const existing = readPromotionState(planPath, PLAN_FILE);
      if (existing.pointer === pointer && existing.to === version && existing.digest === manifest.digest &&
          existing.run_url === runUrl) return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    requirePromotionFloor(acr, channels, version);
    const previous = priorVersion(config, registries, pointer, version, manifest.digest);
    if (compareVersions(version, previous.version) < 0) throw Error('Site rollback requires a new higher patch than production');
    const plan = { pointer, from: previous.version, to: version, previous_digest: previous.digest,
      digest: manifest.digest, time: new Date().toISOString(), run_url: runUrl };
    const minor = aliases.find(alias => alias !== pointer && alias !== 'latest');
    if (minor) {
      plan.minor = priorVersion(config, registries, minor, version, manifest.digest);
      if (compareVersions(version, plan.minor.version) < 0) {
        throw Error(`Site rollback on ${minor} requires a new higher patch than production`);
      }
    }
    writePromotionDocument(planPath, promotionDocument(plan, PLAN_FILE));
    return;
  }

  if (action === 'apply-promotion') {
    const plan = readPromotionState(planPath, PLAN_FILE);
    if (plan.pointer !== pointer || plan.to !== version || plan.digest !== manifest.digest || plan.run_url !== runUrl) {
      throw Error('Promotion plan does not match this run');
    }
    protectPromotionVersion(acr, channels, version, manifest.digest);
    for (const alias of aliases) {
      for (const image of registries) {
        if (artifactDigest(`${image}:${alias}`, true) !== manifest.digest) setTag(image, alias, image, manifest.digest);
      }
    }
    requireMatchingAliases(registries, aliases, manifest.digest);
    const record = { pointer, from: plan.from, to: version, source_sha: manifest.revision,
      version_tag: manifest.tag, trigger, run_url: runUrl, time: plan.time, digest: manifest.digest };
    writePromotionDocument(recordPath, promotionDocument(record, RECORD_FILE));
    return;
  }

  const record = readPromotionState(recordPath, RECORD_FILE);
  if (record.pointer !== pointer || record.to !== version || record.source_sha !== manifest.revision ||
      record.digest !== manifest.digest || record.run_url !== runUrl) throw Error('Promotion record does not match this run');
  requireMatchingAliases(registries, aliases, manifest.digest);
}

function versionSortKey(version) {
  const hotfix = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-hotfix\.(0|[1-9]\d*)$/.exec(version);
  if (hotfix) {
    return [BigInt(hotfix[1]), BigInt(hotfix[2]), BigInt(hotfix[3]), 1n, BigInt(hotfix[4])];
  }
  if (!VERSION.test(version)) throw Error('Expected a full X.Y.Z or hotfix version');
  return [...version.split('.').map(part => BigInt(part)), 0n, 0n];
}

export function compareVersions(a, b) {
  const left = versionSortKey(a);
  const right = versionSortKey(b);
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
  }
  return 0;
}

const PROMOTION_TAG = 'site-promotion-';

function acrLocation(image) {
  const location = image.match(/^([a-z][a-z0-9]+)\.azurecr\.io\/(.+)$/);
  if (!location) throw Error('Invalid ACR image');
  return { registry: location[1], repository: location[2] };
}

function requirePromotionFloor(acr, channels, version) {
  const { registry, repository } = acrLocation(acr);
  const tags = JSON.parse(command('az', ['acr', 'repository', 'show-tags', '--name', registry,
    '--repository', repository, '--query', `[?starts_with(@, '${PROMOTION_TAG}')]`, '--output', 'json']));
  for (const channel of channels) {
    const prefix = `${PROMOTION_TAG}${channel}-`;
    const versions = tags.filter(tag => tag.startsWith(prefix)).map(tag => tag.slice(prefix.length));
    if (versions.some(prior => (VERSION.test(prior) || HOTFIX.test(prior)) && compareVersions(version, prior) < 0)) {
      throw Error(`Site rollback on ${channel} requires a new higher patch than production`);
    }
  }
}

function protectPromotionVersion(acr, channels, version, digest) {
  const { registry, repository } = acrLocation(acr);
  for (const channel of channels) {
    const tag = `${PROMOTION_TAG}${channel}-${version}`;
    const existing = artifactDigest(`${acr}:${tag}`, true);
    if (existing && existing !== digest) throw Error('ACR promotion history disagrees with the verified image');
    if (!existing) setTag(acr, tag, acr, digest);
    command('az', ['acr', 'repository', 'update', '--name', registry, '--image', `${repository}:${tag}`,
      '--write-enabled', 'false', '--delete-enabled', 'false', '--output', 'none']);
  }
}

function priorVersion(config, registries, pointer, version, targetDigest) {
  const digests = registries.map(image => artifactDigest(`${image}:${pointer}`, true));
  if (digests.every(digest => !digest)) return { version, digest: null };

  const [ghcrDigest, acrDigest] = digests;
  let current = acrDigest ?? ghcrDigest;
  if (acrDigest && ghcrDigest && acrDigest !== ghcrDigest) {
    const incumbent = [ghcrDigest, acrDigest].find(digest => digest && digest !== targetDigest);
    if (!incumbent) throw Error('Production registries disagree without an in-progress promotion');
    current = incumbent;
  }
  if (!current) return { version, digest: null };
  const matchesDigest = candidate => registries.some(image => {
    const bare = artifactDigest(`${image}:${candidate}`, true);
    const tagged = artifactDigest(`${image}:v${candidate}`, true);
    return bare === current || tagged === current;
  });
  const tags = command('gh', ['api', '--paginate', `repos/${config.repository}/git/refs/tags?per_page=100`,
    '--jq', '.[] | select(.ref | startswith("refs/tags/v")) | .ref'])
    .trim().split('\n').filter(Boolean).map(ref => ref.slice('refs/tags/'.length));
  const candidates = tags.map(tag => tag.slice(1)).filter(candidate => (VERSION.test(candidate) || HOTFIX.test(candidate)) &&
    (pointer === 'prod' || candidate.replace(/-hotfix\.\d+$/, '').startsWith(`${pointer}.`)));
  const matches = candidates.filter(matchesDigest);
  if (matches.length !== 1) throw Error('Existing pointer cannot be mapped to exactly one published version');
  return { version: matches[0], digest: current };
}

export function isEntrypoint(moduleUrl) {
  return process.argv[1] && moduleUrl === pathToFileURL(resolve(process.argv[1])).href;
}
