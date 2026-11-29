import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RUN = /^[1-9][0-9]*$/;
const ASSET = 'release-manifest.json';
const WORKFLOWS = '.github/workflows/';
const PROVENANCE = 'https://slsa.dev/provenance/v1';

export function releaseVersion(input) {
  const version = String(input ?? '').replace(/^v/, '');
  if (!VERSION.test(version) || version.trim() !== version) throw Error('Expected a full X.Y.Z version');
  return version;
}

export function productionAliases(version, pointer, includeMinor = false) {
  const line = releaseVersion(version).split('.').slice(0, 2).join('.');
  if (pointer !== 'prod' && pointer !== line) throw Error('Pointer must be prod or the selected minor line');
  return [...new Set(['latest', ...(includeMinor ? [line] : []), pointer])];
}

export function verifyManifest(manifest, { repository, image, revision, tag, channel }) {
  if (!manifest || manifest.schema !== 1 || manifest.repository !== repository ||
      manifest.image !== image || manifest.channel !== channel || manifest.tag !== tag ||
      !SHA.test(revision) || manifest.revision !== revision ||
      ('source_sha' in manifest && manifest.source_sha !== revision) ||
      !DIGEST.test(manifest.digest) || typeof manifest.test_run_id !== 'string' ||
      !RUN.test(manifest.test_run_id)) throw Error('Invalid release manifest');
  return manifest;
}

export function matchingAttestation(results, runUrl, attempt) {
  return results.some(result => {
    const provenance = result.verificationResult?.statement?.predicate;
    return provenance?.runDetails?.metadata?.invocationId === `${runUrl}/attempts/${attempt}`;
  });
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

function missingRelease(path) {
  try { return github(path); }
  catch (error) {
    if (/\(HTTP 404\)/.test(String(error.stderr))) return null;
    throw error;
  }
}

function releaseForPublication(repository, tag) {
  const published = missingRelease(`repos/${repository}/releases/tags/${tag}`);
  if (published) return published;
  const drafts = command('gh', ['api', '--paginate', `repos/${repository}/releases?per_page=100`,
    '--jq', `.[] | select(.draft and .tag_name == ${JSON.stringify(tag)}) | @json`])
    .trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  if (drafts.length > 1) throw Error('Multiple release drafts match the tag');
  return drafts[0] ?? null;
}

function resumeDraft(repository, release, tag, path) {
  if (!release.draft || !release.prerelease || release.tag_name !== tag ||
      release.author?.login !== 'github-actions[bot]') throw Error('Release draft is not owned by candidate publication');
  command('gh', ['release', 'upload', tag, '--repo', repository, path, '--clobber']);
  command('gh', ['release', 'edit', tag, '--repo', repository, '--draft=false', '--prerelease', '--latest=false']);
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

function downloadRelease(repository, tag, prerelease, path) {
  const release = missingRelease(`repos/${repository}/releases/tags/${tag}`);
  if (!release) return null;
  const assets = release.assets?.filter(asset => asset.name === ASSET);
  if (release.tag_name !== tag || release.draft || (prerelease && release.prerelease !== true) || assets?.length !== 1 ||
      assets[0].size < 1 || assets[0].size > 16384) throw Error(`Invalid release record ${tag}`);
  command('gh', ['release', 'download', tag, '--repo', repository, '--pattern', ASSET, '--output', path, '--clobber']);
  return release;
}

function readManifest(path, expected, tag, channel) {
  return verifyManifest(JSON.parse(readFileSync(path, 'utf8')), { ...expected, tag, channel });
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

function verifyAttestation(path, repository, workflow, ref, revision) {
  return JSON.parse(command('gh', ['attestation', 'verify', path, '--repo', repository,
    '--signer-workflow', `${repository}/${WORKFLOWS}${workflow}`, '--source-ref', ref,
    '--source-digest', revision, '--predicate-type', PROVENANCE, '--format', 'json']));
}

function verifyTestRun(config, manifest, path, attempt) {
  const run = github(`repos/${config.repository}/actions/runs/${manifest.test_run_id}`);
  if (String(run.id) !== manifest.test_run_id || run.head_sha !== manifest.revision ||
      run.head_branch !== config.testBranch || !config.testEvents.includes(run.event) ||
      run.status !== 'completed' || run.path?.split('@')[0] !== WORKFLOWS + config.testWorkflow ||
      !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) throw Error('Expected a successful TEST qualification run');
  const runUrl = `https://github.com/${config.repository}/actions/runs/${manifest.test_run_id}`;
  const verified = verifyAttestation(path, config.repository, config.testWorkflow,
    `refs/heads/${config.testBranch}`, manifest.revision);
  if (attempt !== undefined && (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > run.run_attempt)) {
    throw Error('Invalid TEST run attempt');
  }
  const attempts = attempt === undefined
    ? verified.map(result => result.verificationResult?.statement?.predicate?.runDetails?.metadata?.invocationId)
      .filter(id => typeof id === 'string' && id.startsWith(`${runUrl}/attempts/`))
      .map(id => Number(id.slice(`${runUrl}/attempts/`.length)))
      .filter(n => Number.isSafeInteger(n) && n > 0 && n <= run.run_attempt)
    : [attempt];
  for (const n of new Set(attempts)) {
    if (!matchingAttestation(verified, runUrl, n)) continue;
    const evidence = n === run.run_attempt ? run : github(`repos/${config.repository}/actions/runs/${run.id}/attempts/${n}`);
    if (evidence.conclusion === 'success') return;
  }
  throw Error('TEST manifest was not signed by a successful run attempt');
}

function verifyReleaseRun(config, manifest, path, tag) {
  const verified = verifyAttestation(path, config.repository, 'release.yml', `refs/tags/${tag}`, manifest.revision);
  if (!verified.length) throw Error('Release lacks the tag publication attestation');
}

export function runPromotionCommand(config) {
  return main(config).catch(error => {
    console.error(`Release channel operation failed: ${error.message}`);
    if (error.stderr) console.error(String(error.stderr).trim());
    process.exitCode = 1;
  });
}

async function main(config) {
  const [action] = process.argv.slice(2);
  const env = process.env;
  if (env.GITHUB_REPOSITORY !== config.repository || !SHA.test(env.GITHUB_SHA)) throw Error('Unexpected repository or revision');
  const path = join(env.RUNNER_TEMP, ASSET);
  const tagEvent = action === 'prepare-version' || action === 'publish-version';
  const version = releaseVersion(tagEvent ? env.GITHUB_REF_NAME : env.RELEASE_VERSION);
  const tag = `v${version}`;
  if (tagEvent ? env.GITHUB_REF !== `refs/tags/${tag}` :
      (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== `refs/heads/${config.defaultBranch}`)) {
    throw Error('Unexpected release workflow ref');
  }
  const revision = tagCommit(config.repository, tag);
  if (tagEvent && revision !== env.GITHUB_SHA) throw Error('Version tag moved during publication');
  requireDefaultBranchCommit(config, revision);
  const testTag = `test-${revision}`;
  const temporary = mkdtempSync(join(tmpdir(), 'site-release-'));
  try {
    const testPath = join(temporary, ASSET);
    const deadline = Date.now() + (config.testWaitMinutes ?? 45) * 60_000;
    let testRelease;
    do {
      testRelease = downloadRelease(config.repository, testTag, true, testPath);
      if (testRelease || action !== 'prepare-version' || Date.now() >= deadline) break;
      await delay(15_000);
    } while (true);
    if (!testRelease || tagCommit(config.repository, testTag) !== revision) throw Error('No matching TEST-passed prerelease');
    const test = readManifest(testPath, { ...config, revision }, testTag, 'test');
    if (action === 'prepare-version') {
      while (github(`repos/${config.repository}/actions/runs/${test.test_run_id}`).status !== 'completed' && Date.now() < deadline) {
        await delay(15_000);
      }
      verifyTestRun(config, test, testPath, test.test_run_attempt);
      const manifest = {
        schema: 1, repository: config.repository, channel: 'prod', tag, revision,
        image: config.image, digest: test.digest, test_run_id: test.test_run_id,
        ...(!config.legacyReleaseSchema && { source_sha: revision }),
      };
      writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
      return;
    }

    if (action === 'publish-version') {
      const existingPath = join(temporary, 'existing.json');
      const existing = releaseForPublication(config.repository, tag);
      if (existing && !existing.draft) downloadRelease(config.repository, tag, false, existingPath);
      const releasePath = existing && !existing.draft ? existingPath : path;
      const manifest = readManifest(releasePath, { ...config, revision }, tag, 'prod');
      if (manifest.digest !== test.digest || manifest.test_run_id !== test.test_run_id) throw Error('Version differs from TEST record');
      verifyTestRun(config, test, testPath, test.test_run_attempt);
      verifyReleaseRun(config, manifest, releasePath, tag);
      publishVersion(config, env.ACR_IMAGE, tag, version, manifest, releasePath, existing);
      return;
    }

    if (action !== 'promote' && (action !== 'verify-version' || !config.legacyVersionDeploy)) throw Error('Unknown release channel operation');
    const release = downloadRelease(config.repository, tag, false, path);
    if (!release) throw Error('Publish the signed version release first');
    const manifest = readManifest(path, { ...config, revision }, tag, 'prod');
    if (manifest.digest !== test.digest || manifest.test_run_id !== test.test_run_id) throw Error('Version differs from TEST record');
    verifyTestRun(config, test, testPath, test.test_run_attempt);
    verifyReleaseRun(config, manifest, path, tag);
    const registries = [config.image, env.ACR_IMAGE];
    if (!env.ACR_IMAGE || registries.some(image => artifactDigest(`${image}:${version}`) !== manifest.digest)) {
      throw Error('Version tags do not match the signed TEST digest in both registries');
    }
    if (action === 'verify-version') {
      writeFileSync(join(env.RUNNER_TEMP, 'verified-version.env'),
        `VERSION=${version}\nCANDIDATE_REVISION=${revision}\nEXPECTED_DIGEST=${manifest.digest}\n`);
      return;
    }
    promote(config, env, release, registries, manifest, version);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function publishVersion(config, acr, tag, version, manifest, path, existing) {
  if (!acr) throw Error('ACR image is required');
  const registries = [config.image, acr];
  const tagged = registries.map(image => artifactDigest(`${image}:${version}`, true));
  if (tagged.some(digest => digest && digest !== manifest.digest)) throw Error('Version tag is immutable');
  if (artifactDigest(`${config.image}@${manifest.digest}`) !== manifest.digest) throw Error('TEST image is missing from GHCR');
  for (const [index, image] of registries.entries()) {
    if (tagged[index] === null) setTag(image, version, config.image, manifest.digest);
  }
  if (existing?.draft) {
    resumeDraft(config.repository, existing, tag, path);
  } else if (!existing) {
    const template = readFileSync(new URL('../.github/RELEASE_TEMPLATE.md', import.meta.url), 'utf8').trim();
    const notes = `Qualified image: \`${config.image}:${version}\` (\`${manifest.digest}\`)\n\nSource: \`${manifest.revision}\`\n\n${template}`;
    command('gh', ['release', 'create', tag, '--repo', config.repository, '--verify-tag', '--prerelease', '--latest=false',
      '--title', tag, '--notes', notes, path]);
  }
}

const PENDING = /(?:^|\n)<!-- hypermesh-promotion-pending (\{[^\n]*\}) -->\n?/;

function readPending(body) {
  const marker = body.match(PENDING);
  return marker ? JSON.parse(marker[1]) : null;
}

function putPending(body, state) {
  return `${body.replace(PENDING, '').trimEnd()}\n\n<!-- hypermesh-promotion-pending ${JSON.stringify(state)} -->\n`;
}

const PROMOTION_PLAN_CONTEXT = 'site-promotion-plan';
const PROMOTION_RECORD_CONTEXT = 'site-promotion-record';

function promotionChecksum(plan) {
  const canonical = JSON.stringify(plan, Object.keys(plan).sort((a, b) => a.localeCompare(b, 'en')));
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

function publishPromotionStatus(config, revision, record, context) {
  command('gh', ['api', '-X', 'POST', `repos/${config.repository}/statuses/${revision}`,
    '-f', 'state=success', '-f', `context=${context}`,
    '-f', `target_url=${record.run_url}`, '-f', `description=${promotionChecksum(record)}`]);
}

function authenticatedPromotionStatus(config, revision, record, context) {
  const prefix = `https://github.com/${config.repository}/actions/runs/`;
  if (!SHA.test(revision) || typeof record?.run_url !== 'string' || !record.run_url.startsWith(prefix)) return null;
  const runId = record.run_url.slice(prefix.length);
  if (!RUN.test(runId)) return null;
  const pages = JSON.parse(command('gh', ['api', '--paginate', '--slurp',
    `repos/${config.repository}/commits/${revision}/statuses?per_page=100`]));
  const checksum = promotionChecksum(record);
  if (!pages.flat().some(status => status.creator?.login === 'github-actions[bot]' &&
      status.context === context && status.state === 'success' &&
      status.target_url === record.run_url && status.description === checksum)) return null;
  const run = github(`repos/${config.repository}/actions/runs/${runId}`);
  if (String(run.id) !== runId || run.event !== 'workflow_dispatch' || run.head_branch !== config.defaultBranch ||
      run.path?.split('@')[0] !== WORKFLOWS + (config.promotionWorkflow ?? 'promote.yml')) return null;
  return record;
}

function promote(config, env, release, registries, manifest, version) {
  const pointer = env.RELEASE_POINTER || 'prod';
  const aliases = productionAliases(version, pointer, config.includeMinor);
  const actor = env.GITHUB_ACTOR;
  const trigger = actor === 'infra-action-scheduler[bot]' ? 'weekly' : actor;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(trigger) || !RUN.test(env.GITHUB_RUN_ID)) throw Error('Unexpected promotion actor or run');

  const body = release.body ?? '';
  const pending = authenticatedPromotionStatus(config, manifest.revision, readPending(body), PROMOTION_PLAN_CONTEXT);
  const previous = priorVersion(config, registries, pointer, version, manifest.digest, pending);
  if (compareVersions(version, previous.version) < 0) throw Error('Site rollback requires a new higher patch of the qualified image');
  const runUrl = `https://github.com/${config.repository}/actions/runs/${env.GITHUB_RUN_ID}`;
  const time = new Date().toISOString();
  const state = { pointer, from: previous.version, to: version, previous_digest: previous.digest,
    digest: manifest.digest, time, run_url: runUrl };

  // Keep the original transition across retries, without exposing a complete
  // promotion note to Infra before both registries have been checked.
  const edit = ['release', 'edit', manifest.tag, '--repo', config.repository];
  publishPromotionStatus(config, manifest.revision, state, PROMOTION_PLAN_CONTEXT);
  command('gh', [...edit, '--notes', putPending(body, state)]);

  for (const alias of aliases) {
    for (const image of registries) {
      if (artifactDigest(`${image}:${alias}`, true) !== manifest.digest) setTag(image, alias, image, manifest.digest);
    }
  }
  for (const image of registries) {
    for (const alias of aliases) {
      if (artifactDigest(`${image}:${alias}`) !== manifest.digest) throw Error('Production aliases disagree');
    }
  }

  const record = { pointer, from: previous.version, to: version, source_sha: manifest.revision,
    test_record: `test-${manifest.revision}`, trigger, run_url: runUrl, time, digest: manifest.digest };
  const notes = promotionNotes(body.replace(PENDING, ''), record);
  publishPromotionStatus(config, manifest.revision, record, PROMOTION_RECORD_CONTEXT);
  command('gh', [...edit, '--notes', notes, '--prerelease=false', '--latest=false']);
}

function compareVersions(a, b) {
  const left = a.split('.').map(BigInt);
  const right = b.split('.').map(BigInt);
  for (const [index, part] of left.entries()) {
    if (part !== right[index]) return part > right[index] ? 1 : -1;
  }
  return 0;
}

function priorVersion(config, registries, pointer, version, targetDigest, pending) {
  const digests = registries.map(image => artifactDigest(`${image}:${pointer}`, true));
  if (digests.every(digest => !digest) && !pending) return { version, digest: null };
  const releases = command('gh', ['api', '--paginate', `repos/${config.repository}/releases?per_page=100`,
    '--jq', '.[] | select(.draft == false and .prerelease == false) | [.tag_name, .body] | @json'])
    .trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const records = releases.flatMap(([tag, body]) => [...(body ?? '').matchAll(/```hypermesh-promotion\n([\s\S]*?)\n```/g)]
    .map(match => Object.fromEntries(match[1].split('\n').map(line => line.split(/: (.*)/s, 2))))
    .filter(record => record.pointer === pointer && VERSION.test(record.to) && tag === `v${record.to}`));
  records.sort((a, b) => String(b.time).localeCompare(String(a.time)));
  const authenticated = note => authenticatedPromotionStatus(config, note.source_sha, note, PROMOTION_RECORD_CONTEXT);
  const latest = pending ? records.find(authenticated) : null;

  if (pending?.pointer === pointer && pending.to === version && pending.digest === targetDigest &&
      VERSION.test(pending.from) && (pending.previous_digest === null || DIGEST.test(pending.previous_digest)) &&
      (!latest || pending.time >= latest.time) &&
      digests.every(digest => digest === null || digest === pending.previous_digest || digest === targetDigest)) {
    return { version: pending.from, digest: pending.previous_digest };
  }

  const [ghcrDigest, acrDigest] = digests;
  if (acrDigest && ghcrDigest && acrDigest !== ghcrDigest) throw Error('Production registries disagree without an in-progress promotion');
  const current = acrDigest ?? ghcrDigest;
  if (!current) return { version, digest: null };
  const matchesDigest = candidate => registries.some(image => artifactDigest(`${image}:${candidate}`, true) === current);
  for (const record of records) {
    if (record.digest === current && matchesDigest(record.to) && authenticated(record)) {
      return { version: record.to, digest: current };
    }
  }
  const candidates = releases.map(([tag]) => tag.slice(1)).filter(candidate => VERSION.test(candidate) &&
    (pointer === 'prod' || candidate.startsWith(`${pointer}.`)));
  const matches = candidates.filter(matchesDigest);
  if (matches.length !== 1) throw Error('Existing pointer cannot be mapped to exactly one published version');
  return { version: matches[0], digest: current };
}

export function isEntrypoint(moduleUrl) {
  return process.argv[1] && moduleUrl === pathToFileURL(resolve(process.argv[1])).href;
}
