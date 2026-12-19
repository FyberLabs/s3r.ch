import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compareVersions, productionAliases, promotionNotes, releaseVersion, verifyManifest } from './site-promotion.mjs';

const base = new URL('../', import.meta.url);
const script = fileURLToPath(new URL('./site-release.mjs', import.meta.url));
const configText = readFileSync(script, 'utf8');
const configured = key => configText.match(new RegExp(`^  ${key}: "([^"]+)"`, 'm'))[1];
const repository = configured('repository');
const image = configured('image');
const branch = configured('defaultBranch');
const testWorkflow = configured('testWorkflow');
const revision = 'a'.repeat(40);
const digest = 'sha256:' + 'b'.repeat(64);
const version = '1.2.3';
const testTag = `test-${revision}`;
const tag = `v${version}`;
const acr = 'fixture.azurecr.io/site';
const testManifest = { schema: 1, repository, image, channel: 'test', tag: testTag,
  revision, source_sha: revision, digest, test_run_id: '123', test_run_attempt: 1 };
const stableManifest = { ...testManifest, channel: 'prod', tag };

test('release inputs, aliases and manifest identity', () => {
  assert.equal(releaseVersion('v1.2.3'), version);
  assert.equal(releaseVersion('v1.2.3-hotfix.1'), '1.2.3-hotfix.1');
  for (const invalid of ['1.2', '1.02.3', '1.2.3@main', '1.2.3-hotfix']) {
    assert.throws(() => releaseVersion(invalid));
  }
  assert.deepEqual(productionAliases(version, 'prod'), []);
  assert.deepEqual(productionAliases(version, 'prod', true), ['1.2']);
  assert.deepEqual(productionAliases(version, '1.2'), ['1.2']);
  assert.throws(() => productionAliases(version, '1.3'));
  assert.equal(compareVersions('0.1.309-hotfix.1', '0.1.309'), 1);
  assert.equal(compareVersions('0.1.309', '0.1.309-hotfix.1'), -1);
  assert.equal(compareVersions('0.1.310', '0.1.309-hotfix.1'), 1);
  const identity = { repository, image, revision, tag, channel: 'prod' };
  assert.equal(verifyManifest(stableManifest, identity), stableManifest);
  assert.throws(() => verifyManifest({ ...stableManifest, source_sha: 'c'.repeat(40) }, identity));
});

test('promotion notes preserve existing text and are idempotent by run', () => {
  const note = { pointer: 'prod', from: '1.2.2', to: version, run_url: 'https://example.invalid/runs/123' };
  const body = promotionNotes('Release notes', note);
  assert.match(body, /^Release notes\n\n```hypermesh-promotion\npointer: prod\nfrom: 1\.2\.2/);
  assert.equal(promotionNotes(body, note), body);
});

test('production promotion dispatch is default-branch only and manual Release workflow is gone', () => {
  assert.equal(existsSync(new URL('.github/workflows/release.yml', base)), false);
  const promotePath = repository === 'TennesseeWindage/website' ? 'deploy.yml' : 'promote.yml';
  const promote = readFileSync(new URL('.github/workflows/' + promotePath, base), 'utf8');
  const deploy = readFileSync(new URL('.github/workflows/deploy.yml', base), 'utf8');
  assert.doesNotMatch(deploy, /^  publish:/m);
  assert.match(promote, /workflow_dispatch:\n\s+inputs:\n\s+version:/);
  assert.match(promote, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  assert.match(promote, /ref: \$\{\{ github\.sha \}\}/);
  assert.doesNotMatch(promote, /ref: .*github\.event\.repository\.default_branch/);
  assert.match(promote, /environment: production/);
  assert.doesNotMatch(promote, /attest-build-provenance/);
  assert.doesNotMatch(promote, /\n  (schedule|push|pull_request):/);
});

function workflowFixture(action, options = {}) {
  const promoVersion = options.promotionVersion ?? version;
  const promoTag = `v${promoVersion}`;
  const promoStable = { ...stableManifest, tag: promoTag };
  const dir = mkdtempSync(join(tmpdir(), 'site-promotion-unit-'));
  const statePath = join(dir, 'state.json');
  const artifacts = {
    [`${image}@${digest}`]: digest, [`${acr}@${digest}`]: digest,
    ...(!options.noVersionTags && { [`${image}:${promoTag}`]: digest, [`${acr}:${promoTag}`]: digest }),
    ...(options.badVersionTag && { [`${acr}:${tag}`]: 'sha256:' + 'e'.repeat(64) }),
  };
  const oldDigest = 'sha256:' + 'd'.repeat(64);
  const priorVersion = options.promotionVersion ? '0.1.309'
    : options.forgedPending || options.forgedHistory || options.truncatedHistory ? '1.3.0' : '1.2.2';
  const hasIncumbent = options.interrupted === 'legacy' || options.forgedPending || options.unpromotedVersion || options.otherPointer || options.minorAhead || options.promotionVersion;
  if (options.promotionVersion) {
    for (const registry of [image, acr]) {
      artifacts[`${registry}:1.2`] = oldDigest;
      artifacts[`${registry}:v0.1.309`] = oldDigest;
    }
  }
  if (hasIncumbent || options.forgedHistory || options.truncatedHistory) {
    for (const registry of [image, acr]) {
      artifacts[`${registry}:${options.otherPointer ? '1.3' : '1.2'}`] = oldDigest;
      artifacts[`${registry}:${priorVersion}`] = oldDigest;
      if (options.forgedHistory || options.truncatedHistory) artifacts[`${registry}:1.2.2`] = oldDigest;
      if (options.unpromotedVersion) artifacts[`${registry}:1.2.4`] = oldDigest;
      if (options.otherPointer) artifacts[`${registry}:1.3.0`] = oldDigest;
      if (registry === acr && options.truncatedHistory) artifacts[`${acr}:site-promotion-1.2-1.3.0`] = oldDigest;
      if (registry === acr && options.otherPointer) artifacts[`${acr}:site-promotion-1.3-1.3.0`] = oldDigest;
      if (options.interrupted === 'legacy') artifacts[`${registry}:1.2`] = oldDigest;
      if (options.minorAhead) {
        const minorDigest = 'sha256:' + 'f'.repeat(64);
        artifacts[`${registry}:1.2`] = minorDigest;
        artifacts[`${registry}:1.2.4`] = minorDigest;
      }
    }
  }
  const runUrl = `https://github.com/${repository}/actions/runs/456`;
  const forged = { pointer: 'prod', from: '1.0.0', to: version, previous_digest: oldDigest, digest,
    time: '2026-11-29T20:00:00Z', run_url: runUrl };
  const body = options.forgedPending ? `Release notes\n<!-- hypermesh-promotion-pending ${JSON.stringify(forged)} -->\n` : 'Release notes';
  const confirmed = { pointer: 'prod', from: '1.2.2', to: '1.3.0', source_sha: revision,
    version_tag: tag, trigger: 'owner', run_url: runUrl, time: '2026-11-29T20:00:00Z', digest: oldDigest };
  const laterForgery = { ...confirmed, from: '1.0.0', to: '1.2.2', time: '2026-11-30T20:00:00Z' };
  const history = options.truncatedHistory ? [['v1.2.2', promotionNotes('', laterForgery)]]
    : options.forgedHistory ? [['v1.3.0', promotionNotes('', confirmed)], ['v1.2.2', promotionNotes('', laterForgery)]]
      : options.minorAhead ? [['v1.2.4', 'Minor line incumbent'], ['v1.2.2', 'Production incumbent']] : [];
  const canonical = (value, kind) => {
    const fields = Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b, 'en')));
    return JSON.stringify({ kind, fields }) + '\n';
  };
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const oldProof = hash(canonical(laterForgery, 'site-promotion-record/v1'));
  const proofs = options.truncatedHistory ? [oldProof] : options.forgedHistory
    ? [hash(canonical(confirmed, 'site-promotion-record/v1')), hash(canonical(laterForgery, 'site-promotion-plan/v1'))] : [];
  const untrustedStatus = { creator: { login: 'github-actions[bot]' }, context: 'site-promotion-record',
    state: 'success', target_url: runUrl, description: 'sha256:' + oldProof };
  const gitTags = options.gitTags ?? (options.promotionVersion ? ['refs/tags/v0.1.309', 'refs/tags/' + promoTag]
    : hasIncumbent && !options.forgedHistory && !options.unpromotedVersion && !options.otherPointer && !options.minorAhead
    ? ['refs/tags/v1.2.2', 'refs/tags/v1.2.3']
    : options.unpromotedVersion ? ['refs/tags/v1.2.2', 'refs/tags/v1.2.3']
    : options.otherPointer ? ['refs/tags/v1.2.2', 'refs/tags/v1.2.3', 'refs/tags/v1.3.0']
    : options.minorAhead ? ['refs/tags/v1.2.2', 'refs/tags/v1.2.4']
    : ['refs/tags/' + tag]);
  const state = { body, proofs, gitTags,
    claims: options.forgedHistory ? [untrustedStatus] : [], history, priorVersion, interrupt: options.interrupted,
    oldVersion: hasIncumbent,
    repository, image, acr, branch, revision, testWorkflow, testTag, tag: promoTag, testManifest, stableManifest: promoStable,
    hasVersion: !options.noVersionTags, draftTag: options.draft ? (action === 'publish-test' ? testTag : tag) : null, divergent: options.divergent, invalidSignature: options.invalidSignature, artifacts, copies: [], lockedTags: [], lockDenied: options.lockDenied, notes: null };
  writeFileSync(statePath, JSON.stringify(state));
  writeFileSync(join(dir, 'release-manifest.json'), JSON.stringify(stableManifest));
  const program = `#!/usr/bin/env node
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const state = JSON.parse(fs.readFileSync(process.env.FIXTURE_STATE));
const [a, b, c, ...rest] = process.argv.slice(2);
const save = () => fs.writeFileSync(process.env.FIXTURE_STATE, JSON.stringify(state));
const reply = object => process.stdout.write(JSON.stringify(object));
const fail = message => { console.error(message); process.exit(1); };
if (path.basename(process.argv[1]) === 'az') {
  const prefix = state.acr + ':';
  if (c === 'show-tags') {
    reply(Object.keys(state.artifacts).filter(ref => ref.startsWith(prefix + 'site-promotion-'))
      .map(ref => ref.slice(prefix.length)));
  } else if (c === 'update') {
    if (state.lockDenied) fail('ACR tag lock denied');
    const image = rest[rest.indexOf('--image') + 1];
    const registry = rest[rest.indexOf('--name') + 1];
    const target = registry + '.azurecr.io/' + image;
    if (!state.artifacts[target] || rest[rest.indexOf('--write-enabled') + 1] !== 'false' ||
        rest[rest.indexOf('--delete-enabled') + 1] !== 'false') fail('unsafe marker update');
    if (!state.lockedTags.includes(target)) state.lockedTags.push(target);
    save();
  } else fail('unexpected ACR call');
} else if (path.basename(process.argv[1]) === 'docker') {
  const imagetoolsInspect = a === 'buildx' && b === 'imagetools' && c === 'inspect';
  const imagetoolsCreate = a === 'buildx' && b === 'imagetools' && c === 'create';
  if (imagetoolsInspect || c === 'inspect') {
    const ref = imagetoolsInspect
      ? (rest.includes('--raw') ? rest.at(-1) : rest.find(arg => arg.includes('.io/')))
      : rest[0];
    if (!state.artifacts[ref]) fail('manifest not found');
    const digest = state.artifacts[ref];
    if (rest.includes('--raw')) {
      if (ref.includes('@') || /^sha256:/.test(ref)) {
        process.stdout.write(JSON.stringify({ config: { Labels: { 'org.opencontainers.image.revision': state.revision } } }));
      } else {
        const body = JSON.stringify({ config: { digest }, layers: [] });
        process.stdout.write(body);
      }
    } else if (rest.includes('{{json .Manifest}}')) reply({ digest });
    else if (rest.includes('{{json .Image}}')) reply({ config: { Labels: { 'org.opencontainers.image.revision': state.revision } } });
    else reply({ digest });
  } else if (imagetoolsCreate || c === 'create') {
    const target = imagetoolsCreate ? rest[rest.indexOf('--tag') + 1] : rest[rest.length - 2];
    const source = rest.at(-1);
    if (state.interrupt && target === state.acr + ':1.2') {
      state.interrupt = false;
      save();
      fail('interrupted ACR promotion');
    }
    const digest = state.artifacts[source];
    if (!digest) fail('source missing');
    state.artifacts[target] = digest;
    state.copies.push(target);
    save();
  } else fail('unexpected Docker call');
} else if (a === 'attestation') {
  if (state.invalidSignature) fail('missing signature');
  const signer = rest[rest.indexOf('--signer-workflow') + 1];
  const isOwnerPromotion = signer?.endsWith('/promote.yml') ||
    (state.repository === 'TennesseeWindage/website' && signer?.endsWith('/deploy.yml'));
  const content = fs.readFileSync(c);
  const digest = crypto.createHash('sha256').update(content).digest('hex');
  if (isOwnerPromotion && !state.proofs.includes(digest)) return reply([]);
  const invocationId = 'https://github.com/' + state.repository + '/actions/runs/' + (isOwnerPromotion ? 456 : 123) + '/attempts/1';
  reply([{ verificationResult: { statement: { predicate: { runDetails: { metadata: { invocationId } } } } } }]);
} else if (a === 'api') {
  if (b === '-X' && c === 'POST' && rest[0].includes('/statuses/')) {
    const fields = Object.fromEntries(rest.slice(1).filter((value, index) => index % 2 === 1).map(value => value.split('=', 2)));
    state.claims.push({ creator: { login: 'github-actions[bot]' }, ...fields });
    save();
    reply({ state: 'success' });
  } else if (b === '--paginate' && c === '--slurp') {
    reply([state.claims]);
  } else if (b === '--paginate') {
    const selector = rest.at(-1) ?? '';
    if (c.includes('/git/refs/tags')) {
      for (const ref of state.gitTags) process.stdout.write(ref + '\\n');
    } else if (selector.includes('select(.draft') && state.draftTag && selector.includes(state.draftTag)) {
      reply({ draft: true, prerelease: true, tag_name: state.draftTag,
        target_commitish: state.revision, author: { login: 'github-actions[bot]' } });
    } else if (state.history.length) {
      process.stdout.write(state.history.map(row => JSON.stringify(row)).join('\\n'));
    } else if (state.oldVersion) reply(['v' + state.priorVersion, 'Previous version']);
  } else if (b.includes('/compare/')) {
    reply({ status: state.divergent ? 'diverged' : 'ahead',
      merge_base_commit: { sha: state.divergent ? '0'.repeat(40) : state.revision } });
  } else if (b.includes('/git/ref/tags/')) reply({ object: { type: 'commit', sha: state.revision } });
  else if (b.includes('/releases/tags/')) {
    const prerelease = b.endsWith('/' + state.testTag);
    if (b.endsWith('/' + state.draftTag) || (!prerelease && !state.hasVersion)) fail('gh: Not Found (HTTP 404)');
    reply({ tag_name: prerelease ? state.testTag : state.tag, draft: false, prerelease, body: state.body,
      assets: [{ name: 'release-manifest.json', size: 500 }] });
  } else if (b.includes('/actions/workflows/') && b.includes('/runs?')) {
    reply({ workflow_runs: [{ id: 123, head_sha: state.revision, head_branch: state.branch, event: 'push',
      path: '.github/workflows/' + state.testWorkflow, status: 'completed', conclusion: 'success', run_attempt: 1 }] });
  } else if (b.includes('/actions/runs/456')) {
    const workflow = state.repository === 'TennesseeWindage/website' ? 'deploy.yml' : 'promote.yml';
    reply({ id: 456, head_sha: state.revision, run_attempt: 1, event: 'workflow_dispatch',
      head_branch: state.branch, path: '.github/workflows/' + workflow });
  } else if (b.includes('/actions/runs/123')) {
    reply({ id: 123, head_sha: state.revision, head_branch: state.branch, event: state.testWorkflow === 'qualify-test.yml' ? 'workflow_dispatch' : 'push',
      path: '.github/workflows/' + state.testWorkflow, status: 'completed', conclusion: 'success', run_attempt: 1 });
  } else fail('unexpected GitHub API call ' + b);
} else if (a === 'release' && b === 'download') {
  fs.writeFileSync(rest[rest.indexOf('--output') + 1], JSON.stringify(c === state.testTag ? state.testManifest : state.stableManifest));
} else if (a === 'release' && b === 'upload') {
  if (c !== state.draftTag || !rest.includes('--clobber')) fail('unexpected upload');
} else if (a === 'release' && b === 'edit') {
  if (rest.includes('--draft=false')) {
    if (state.draftTag !== c || !rest.includes('--prerelease')) fail('invalid draft recovery');
    state.draftTag = null;
    state.hasVersion = true;
    save();
    process.exit(0);
  }
  state.body = rest[rest.indexOf('--notes') + 1];
  if (rest.includes('--prerelease=false')) state.notes = state.body;
  else if (!state.body.includes('hypermesh-promotion-pending')) fail('expected pending transition');
  save();
} else if (a === 'release' && b === 'create') {
  if (!rest.includes('--prerelease') || rest.includes('--latest')) fail('version must remain a candidate');
  state.hasVersion = true;
  save();
} else fail('unexpected GitHub call');
`;
  try {
    for (const tool of ['gh', 'docker', 'az']) writeFileSync(join(dir, tool), program, { mode: 0o700 });
    const runOne = phase => spawnSync(process.execPath, [script, phase], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, FIXTURE_STATE: statePath,
        GITHUB_REPOSITORY: repository, GITHUB_SHA: revision, GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: `refs/heads/${branch}`, GITHUB_REF_NAME: branch,
        GITHUB_RUN_ID: '456', GITHUB_RUN_ATTEMPT: '1', RELEASE_VERSION: promoVersion, RELEASE_POINTER: options.otherPointer ? '1.2' : 'prod', GITHUB_ACTOR: 'infra-action-scheduler[bot]',
        ACR_IMAGE: acr },
      encoding: 'utf8', timeout: 30_000,
    });
    const run = () => {
      if (action !== 'promote') return runOne(action);
      const plan = runOne('plan-promotion');
      if (plan.status !== 0) return plan;
      const apply = runOne('apply-promotion');
      if (apply.status !== 0) return apply;
      return runOne('complete-promotion');
    };
    const first = run();
    if (options.interrupted) {
      assert.equal(first.status, 1, first.stderr);
      assert.match(first.stderr, /interrupted ACR promotion/);
      const incomplete = JSON.parse(readFileSync(statePath));
      assert.ok(incomplete.copies.length >= 1);
      return { ...run(), state: JSON.parse(readFileSync(statePath)) };
    }
    return { ...first, state: JSON.parse(readFileSync(statePath)) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('manual hotfix promotion promotes above the base patch', () => {
  const hotfix = '0.1.309-hotfix.1';
  const result = workflowFixture('promote', { promotionVersion: hotfix });
  assert.equal(result.status, 0, result.stderr);
  const aliases = productionAliases(hotfix, 'prod', repository === 'FyberLabs/s3r.ch');
  const history = aliases.filter(alias => alias !== 'latest').map(alias => `${acr}:site-promotion-${alias}-${hotfix}`);
  assert.deepEqual(result.state.lockedTags, history);
  assert.deepEqual(result.state.copies, [...history, ...aliases.flatMap(alias => [`${image}:${alias}`, `${acr}:${alias}`])]);
});

test('valid promotion moves both registries and appends a weekly receipt', () => {
  const result = workflowFixture('promote');
  assert.equal(result.status, 0, result.stderr);
  const aliases = productionAliases(version, 'prod', repository === 'FyberLabs/s3r.ch');
  const history = aliases.filter(alias => alias !== 'latest').map(alias => `${acr}:site-promotion-${alias}-${version}`);
  assert.deepEqual(result.state.lockedTags, history);
  assert.deepEqual(result.state.copies, [...history, ...aliases.flatMap(alias => [`${image}:${alias}`, `${acr}:${alias}`])]);
  assert.equal(result.state.lockedTags.length, aliases.filter(alias => alias !== 'latest').length);
});

test('the owner cannot move production aliases before the ACR history tag is locked', () => {
  const result = workflowFixture('promote', { lockDenied: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /ACR tag lock denied/);
  assert.equal(result.state.copies.length, 1);
  assert.match(result.state.copies[0], /:site-promotion-/);
});

test('a wrong registry digest prevents all writes', () => {
  const result = workflowFixture('promote', { badVersionTag: true });
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(result.state.copies, []);
});


test('a failed ACR write retains the original production version on retry', () => {
  const result = workflowFixture('promote', { interrupted: 'legacy' });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.state.copies.some(copy => copy.endsWith(':1.2')));
});


test('the first production version survives an interrupted registry write', () => {
  const result = workflowFixture('promote', { interrupted: 'first' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.state.copies.filter(copy => copy.endsWith(':1.2')), [`${image}:1.2`, `${acr}:1.2`]);
});


test('a qualified source outside current default-branch history cannot promote', () => {
  const result = workflowFixture('promote', { divergent: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /outside the current default branch history/);
  assert.deepEqual(result.state.copies, []);
});


test('an omitted release note cannot conceal the ACR promotion floor', () => {
  const result = workflowFixture('promote', { truncatedHistory: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /rollback on 1\.2 requires a new higher patch|Site rollback requires a new higher patch than production/);
  assert.deepEqual(result.state.copies, []);
});


test('an unpromoted candidate sharing the incumbent digest does not block a different promotion', () => {
  const result = workflowFixture('promote', { unpromotedVersion: true });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.state.copies.some(copy => copy.endsWith(':1.2')));
});

test('a newer promotion of the same digest on another release line leaves this line eligible', () => {
  const result = workflowFixture('promote', { otherPointer: true });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.state.copies.some(copy => copy.endsWith(':1.2')));
});

test('a production promotion cannot move its minor alias back to an older patch', () => {
  const result = workflowFixture('promote', { minorAhead: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /rollback on 1\.2 requires a new higher patch|Site rollback requires a new higher patch than production/);
  assert.deepEqual(result.state.copies, []);
});
