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

function verifyAttestation(path, repository, workflow, ref, revision, bundle) {
  return JSON.parse(command('gh', ['attestation', 'verify', path, '--repo', repository,
    '--signer-workflow', `${repository}/${WORKFLOWS}${workflow}`, '--source-ref', ref,
    '--source-digest', revision, '--predicate-type', PROVENANCE, '--format', 'json',
    ...(bundle ? ['--bundle', bundle] : [])]));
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

    if (!['plan-promotion', 'apply-promotion', 'complete-promotion'].includes(action) && (action !== 'verify-version' || !config.legacyVersionDeploy)) throw Error('Unknown release channel operation');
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
    promote(action, config, env, release, registries, manifest, version);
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

const PLAN_FILE = 'promotion-plan.json';
const RECORD_FILE = 'promotion-record.json';

function promotionDocument(record, filename) {
  const kind = filename === PLAN_FILE ? 'site-promotion-plan/v1' : 'site-promotion-record/v1';
  const fields = Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b, 'en')));
  return JSON.stringify({ kind, fields }) + '\n';
}

function readPromotionState(path, filename) {
  const bytes = readFileSync(path, 'utf8');
  const { fields } = JSON.parse(bytes);
  if (!fields || promotionDocument(fields, filename) !== bytes) throw Error('Unexpected promotion attestation document');
  return fields;
}

function verifiedPromotionState(config, record, filename, attempt, bundle) {
  const runUrl = record?.run_url;
  const prefix = `https://github.com/${config.repository}/actions/runs/`;
  if (typeof runUrl !== 'string' || !runUrl.startsWith(prefix)) return null;
  const runId = runUrl.slice(prefix.length);
  if (!RUN.test(runId)) return null;
  const workflow = config.promotionWorkflow ?? 'promote.yml';
  const ref = `refs/heads/${config.defaultBranch}`;
  const run = github(`repos/${config.repository}/actions/runs/${runId}`);
  if (String(run.id) !== runId || run.event !== 'workflow_dispatch' || run.head_branch !== config.defaultBranch ||
      run.path?.split('@')[0] !== WORKFLOWS + workflow || !SHA.test(run.head_sha) ||
      !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) return null;
  const dir = mkdtempSync(join(tmpdir(), 'promotion-attestation-'));
  try {
    const path = join(dir, filename);
    writeFileSync(path, promotionDocument(record, filename));
    let proof;
    try { proof = verifyAttestation(path, config.repository, workflow, ref, run.head_sha, bundle); }
    catch (error) {
      if (/no attestations found|no valid attestations|no matching attestation/i.test(String(error.stderr))) return null;
      throw error;
    }
    const expected = attempt === undefined
      ? proof.map(row => row.verificationResult?.statement?.predicate?.runDetails?.metadata?.invocationId)
        .filter(id => typeof id === 'string' && id.startsWith(`${runUrl}/attempts/`))
        .map(id => Number(id.slice(`${runUrl}/attempts/`.length)))
      : [attempt];
    return expected.some(n => Number.isSafeInteger(n) && n > 0 && n <= run.run_attempt &&
      matchingAttestation(proof, runUrl, n)) ? record : null;
  } finally { rmSync(dir, { recursive: true, force: true }); }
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

function promote(action, config, env, release, registries, manifest, version) {
  const { pointer, aliases, runUrl, trigger, attempt } = promotionContext(config, env, version);
  const body = release.body ?? '';
  const planPath = join(env.RUNNER_TEMP, PLAN_FILE);
  const recordPath = join(env.RUNNER_TEMP, RECORD_FILE);
  const edit = ['release', 'edit', manifest.tag, '--repo', config.repository];

  if (action === 'plan-promotion') {
    const pending = verifiedPromotionState(config, readPending(body), PLAN_FILE);
    const previous = priorVersion(config, registries, pointer, version, manifest.digest, pending);
    if (compareVersions(version, previous.version) < 0) throw Error('Site rollback requires a new higher patch of the qualified image');
    const plan = { pointer, from: previous.version, to: version, previous_digest: previous.digest,
      digest: manifest.digest, time: new Date().toISOString(), run_url: runUrl };
    const minor = aliases.find(alias => alias !== pointer && alias !== 'latest');
    if (minor) {
      const earlier = pending?.minor;
      const minorPending = earlier && { ...pending, pointer: minor, from: earlier.version, previous_digest: earlier.digest };
      plan.minor = priorVersion(config, registries, minor, version, manifest.digest, minorPending);
      if (compareVersions(version, plan.minor.version) < 0) {
        throw Error(`Site rollback on ${minor} requires a new higher patch of the qualified image`);
      }
    }
    writeFileSync(planPath, promotionDocument(plan, PLAN_FILE));
    return;
  }

  if (action === 'apply-promotion') {
    const plan = readPromotionState(planPath, PLAN_FILE);
    if (plan.pointer !== pointer || plan.to !== version || plan.digest !== manifest.digest || plan.run_url !== runUrl ||
        !verifiedPromotionState(config, plan, PLAN_FILE, attempt, env.PROMOTION_PROOF_BUNDLE)) throw Error('Promotion plan lacks the current run attestation');
    // Preserve the signed starting point before touching either registry.
    command('gh', [...edit, '--notes', putPending(body, plan)]);
    for (const alias of aliases) {
      for (const image of registries) {
        if (artifactDigest(`${image}:${alias}`, true) !== manifest.digest) setTag(image, alias, image, manifest.digest);
      }
    }
    requireMatchingAliases(registries, aliases, manifest.digest);
    const record = { pointer, from: plan.from, to: version, source_sha: manifest.revision,
      test_record: `test-${manifest.revision}`, trigger, run_url: runUrl, time: plan.time, digest: manifest.digest };
    writeFileSync(recordPath, promotionDocument(record, RECORD_FILE));
    return;
  }

  const record = readPromotionState(recordPath, RECORD_FILE);
  if (record.pointer !== pointer || record.to !== version || record.source_sha !== manifest.revision ||
      record.digest !== manifest.digest || record.run_url !== runUrl ||
      !verifiedPromotionState(config, record, RECORD_FILE, attempt, env.PROMOTION_PROOF_BUNDLE)) throw Error('Promotion record lacks the current run attestation');
  requireMatchingAliases(registries, aliases, manifest.digest);
  const notes = promotionNotes(body.replace(PENDING, ''), record);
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

function movesPointer(config, version, selectedPointer, pointer) {
  return selectedPointer === pointer ||
    (config.includeMinor && selectedPointer === 'prod' && version.startsWith(`${pointer}.`));
}

function requireRegistryHistory(config, acr, pointer, digest, previous, selected) {
  if (!digest) return;
  const location = acr.match(/^([a-z][a-z0-9]+)\.azurecr\.io\/(.+)$/);
  if (!location || !DIGEST.test(digest)) throw Error('Invalid ACR image or digest');
  const versions = JSON.parse(command('az', ['acr', 'repository', 'show-tags', '--name', location[1],
    '--repository', location[2], '--detail', '--query', `[?digest=='${digest}'].name`, '--output', 'json']));
  const newer = versions.filter(tag => typeof tag === 'string' && VERSION.test(tag) &&
    tag !== selected && compareVersions(tag, previous) > 0);
  if (newer.length === 0) return;

  // Numeric candidates exist before promotion. Corroborate reused digests
  // through Actions history, which a release-note edit cannot change.
  const workflow = config.promotionWorkflow ?? 'promote.yml';
  const branch = encodeURIComponent(config.defaultBranch);
  const endpoint = `repos/${config.repository}/actions/workflows/${workflow}/runs`;
  const pages = JSON.parse(command('gh', ['api', '--paginate', '--slurp',
    `${endpoint}?event=workflow_dispatch&branch=${branch}&status=completed&per_page=100`]));
  const runs = pages.flatMap(page => page.workflow_runs ?? []);
  for (const run of runs) {
    const selectedVersion = /^Promote v?([0-9]+\.[0-9]+\.[0-9]+)$/.exec(run.display_title)?.[1];
    if (!newer.includes(selectedVersion) || !Number.isSafeInteger(run.id) || run.id < 1 ||
        run.head_branch !== config.defaultBranch || run.event !== 'workflow_dispatch' || run.status !== 'completed') continue;
    const jobs = github(`repos/${config.repository}/actions/runs/${run.id}/jobs?filter=all&per_page=100`).jobs;
    const moved = jobs?.some(job => job.name === 'promote' && job.steps?.some(step => {
      const published = /^Publish the signed promotion record for (prod|[0-9]+\.[0-9]+)$/.exec(step.name);
      return step.conclusion === 'success' && published && movesPointer(config, selectedVersion, published[1], pointer);
    }));
    if (moved) throw Error('Registry has a newer promoted version of the incumbent digest');
  }
}

function priorVersion(config, registries, pointer, version, targetDigest, pending) {
  const digests = registries.map(image => artifactDigest(`${image}:${pointer}`, true));
  if (digests.every(digest => !digest) && !pending) return { version, digest: null };
  const releases = command('gh', ['api', '--paginate', `repos/${config.repository}/releases?per_page=100`,
    '--jq', '.[] | select(.draft == false and .prerelease == false) | [.tag_name, .body] | @json'])
    .trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const records = releases.flatMap(([tag, body]) => [...(body ?? '').matchAll(/```hypermesh-promotion\n([\s\S]*?)\n```/g)]
    .map(match => Object.fromEntries(match[1].split('\n').map(line => line.split(/: (.*)/s, 2))))
    .filter(record => VERSION.test(record.to) && tag === `v${record.to}` &&
      movesPointer(config, record.to, record.pointer, pointer)));
  records.sort((a, b) => String(b.time).localeCompare(String(a.time)));
  const authenticated = note => verifiedPromotionState(config, note, RECORD_FILE);
  const latest = pending ? records.find(authenticated) : null;

  if (pending?.pointer === pointer && pending.to === version && pending.digest === targetDigest &&
      VERSION.test(pending.from) && (pending.previous_digest === null || DIGEST.test(pending.previous_digest)) &&
      (!latest || pending.time >= latest.time) &&
      digests.every(digest => digest === null || digest === pending.previous_digest || digest === targetDigest)) {
    requireRegistryHistory(config, registries[1], pointer, pending.previous_digest, pending.from, version);
    return { version: pending.from, digest: pending.previous_digest };
  }

  const [ghcrDigest, acrDigest] = digests;
  if (acrDigest && ghcrDigest && acrDigest !== ghcrDigest) throw Error('Production registries disagree without an in-progress promotion');
  const current = acrDigest ?? ghcrDigest;
  if (!current) return { version, digest: null };
  const matchesDigest = candidate => registries.some(image => artifactDigest(`${image}:${candidate}`, true) === current);
  for (const record of records) {
    if (record.digest === current && matchesDigest(record.to) && authenticated(record)) {
      requireRegistryHistory(config, registries[1], pointer, current, record.to, version);
      return { version: record.to, digest: current };
    }
  }
  const candidates = releases.map(([tag]) => tag.slice(1)).filter(candidate => VERSION.test(candidate) &&
    (pointer === 'prod' || candidate.startsWith(`${pointer}.`)));
  const matches = candidates.filter(matchesDigest);
  if (matches.length !== 1) throw Error('Existing pointer cannot be mapped to exactly one published version');
  requireRegistryHistory(config, registries[1], pointer, current, matches[0], version);
  return { version: matches[0], digest: current };
}

export function isEntrypoint(moduleUrl) {
  return process.argv[1] && moduleUrl === pathToFileURL(resolve(process.argv[1])).href;
}
