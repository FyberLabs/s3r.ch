import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { productionAliases, promotionNotes, releaseVersion, verifyManifest } from './site-promotion.mjs';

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
  for (const invalid of ['1.2', '1.02.3', '1.2.3\n', '1.2.3@main']) {
    assert.throws(() => releaseVersion(invalid));
  }
  assert.deepEqual(productionAliases(version, 'prod'), ['latest', 'prod']);
  assert.deepEqual(productionAliases(version, 'prod', true), ['latest', '1.2', 'prod']);
  assert.deepEqual(productionAliases(version, '1.2'), ['latest', '1.2']);
  assert.throws(() => productionAliases(version, '1.3'));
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

test('the tag workflow publishes versions only, and promotion dispatch is default-branch only', () => {
  const release = readFileSync(new URL('.github/workflows/release.yml', base), 'utf8');
  const promotePath = repository === 'TennesseeWindage/website' ? 'deploy.yml' : 'promote.yml';
  const promote = readFileSync(new URL('.github/workflows/' + promotePath, base), 'utf8');
  assert.match(release, /push:\n\s+tags:/);
  assert.match(release, /site-release\.mjs publish-version/);
  assert.doesNotMatch(release.split('\n  publish:')[0], /packages: write|contents: write/);
  assert.doesNotMatch(release, /workflow_dispatch|site-release\.mjs promote|dispatch-static-publish/);
  assert.match(promote, /workflow_dispatch:\n\s+inputs:\n\s+version:/);
  assert.match(promote, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  const admit = release.split('\n  sign:')[0];
  assert.match(admit, /compare\/\$GITHUB_SHA\.\.\.\$default_sha/);
  assert.doesNotMatch(admit, /id-token: write|attestations: write|packages: write/);
  assert.match(admit, /"\$GITHUB_SHA" >> "\$GITHUB_OUTPUT"/);
  assert.match(release, /sign:\n\s+needs: admit/);
  assert.match(release, /publish:\n\s+needs: \[admit, sign\]/);
  assert.equal([...release.matchAll(/ref: \$\{\{ needs\.admit\.outputs\.tooling_sha \}\}/g)].length, 2);
  assert.match(promote, /ref: \$\{\{ github\.sha \}\}/);
  assert.doesNotMatch(promote, /ref: .*github\.event\.repository\.default_branch/);
  assert.match(promote, /SIGNED_ADMISSION_ACTIVE/);
  assert.match(promote, /subject-path: .*promotion-plan\.json/);
  assert.match(promote, /subject-path: .*promotion-record\.json/);
  assert.doesNotMatch(promote, /\n  (schedule|push|pull_request):/);
});

function workflowFixture(action, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'site-promotion-unit-'));
  const statePath = join(dir, 'state.json');
  const artifacts = {
    [`${image}@${digest}`]: digest, [`${acr}@${digest}`]: digest,
    ...(!options.noVersionTags && { [`${image}:${version}`]: digest, [`${acr}:${version}`]: digest }),
    ...(options.badVersionTag && { [`${acr}:${version}`]: 'sha256:' + 'e'.repeat(64) }),
  };
  const oldDigest = 'sha256:' + 'd'.repeat(64);
  const priorVersion = options.forgedPending || options.forgedHistory || options.truncatedHistory ? '1.3.0' : '1.2.2';
  const hasIncumbent = options.interrupted === 'legacy' || options.forgedPending || options.unpromotedVersion || options.otherPointer || options.minorAhead;
  if (hasIncumbent || options.forgedHistory || options.truncatedHistory) {
    for (const registry of [image, acr]) {
      artifacts[`${registry}:${options.otherPointer ? '1.2' : 'prod'}`] = oldDigest;
      artifacts[`${registry}:${priorVersion}`] = oldDigest;
      if (options.forgedHistory || options.truncatedHistory) artifacts[`${registry}:1.2.2`] = oldDigest;
      if (options.unpromotedVersion) artifacts[`${registry}:1.2.4`] = oldDigest;
      if (options.otherPointer) artifacts[`${registry}:1.3.0`] = oldDigest;
      if (registry === acr && options.truncatedHistory) artifacts[`${acr}:site-promotion-prod-1.3.0`] = oldDigest;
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
    test_record: testTag, trigger: 'owner', run_url: runUrl, time: '2026-11-29T20:00:00Z', digest: oldDigest };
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
  const state = { body, proofs,
    claims: options.forgedHistory ? [untrustedStatus] : [], history, priorVersion, interrupt: options.interrupted,
    oldVersion: hasIncumbent,
    repository, image, acr, branch, revision, testWorkflow, testTag, tag, testManifest, stableManifest,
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
  if (c === 'inspect') {
    if (!state.artifacts[rest[0]]) fail('manifest not found');
    reply({ digest: state.artifacts[rest[0]] });
  } else if (c === 'create') {
    const [target, source] = rest.slice(-2);
    if (state.interrupt && target === state.acr + ':prod') {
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
    if (selector.includes('select(.draft') && state.draftTag && selector.includes(state.draftTag)) {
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
    const tagEvent = action === 'publish-version';
    const runOne = phase => spawnSync(process.execPath, [script, phase], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, FIXTURE_STATE: statePath,
        GITHUB_REPOSITORY: repository, GITHUB_SHA: revision, GITHUB_EVENT_NAME: tagEvent ? 'push' : 'workflow_dispatch',
        GITHUB_REF: tagEvent ? `refs/tags/${tag}` : `refs/heads/${branch}`, GITHUB_REF_NAME: tagEvent ? tag : branch,
        GITHUB_RUN_ID: '456', GITHUB_RUN_ATTEMPT: '1', RELEASE_VERSION: version, RELEASE_POINTER: options.otherPointer ? '1.2' : 'prod', GITHUB_ACTOR: 'infra-action-scheduler[bot]',
        SIGNED_RELEASES: 'true', ACR_IMAGE: acr },
      encoding: 'utf8', timeout: 30_000,
    });
    const attest = name => {
      const snapshot = JSON.parse(readFileSync(statePath));
      snapshot.proofs.push(hash(readFileSync(join(dir, name))));
      writeFileSync(statePath, JSON.stringify(snapshot));
    };
    const run = () => {
      if (action !== 'promote') return runOne(action);
      const plan = runOne('plan-promotion');
      if (plan.status !== 0) return plan;
      attest('promotion-plan.json');
      const apply = runOne('apply-promotion');
      if (apply.status !== 0) return apply;
      attest('promotion-record.json');
      return runOne('complete-promotion');
    };
    const first = run();
    if (options.interrupted) {
      assert.equal(first.status, 1, first.stderr);
      assert.match(first.stderr, /interrupted ACR promotion/);
      const incomplete = JSON.parse(readFileSync(statePath));
      assert.equal(incomplete.notes, null);
      assert.match(incomplete.body, /hypermesh-promotion-pending/);
      return { ...run(), state: JSON.parse(readFileSync(statePath)) };
    }
    return { ...first, state: JSON.parse(readFileSync(statePath)) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('version publication leaves all moving aliases alone', () => {
  const result = workflowFixture('publish-version', { noVersionTags: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.state.copies, [`${image}:${version}`, `${acr}:${version}`]);
  assert.equal(result.state.notes, null);
});

test('valid promotion moves both registries and appends a weekly receipt', () => {
  const result = workflowFixture('promote');
  assert.equal(result.status, 0, result.stderr);
  const aliases = productionAliases(version, 'prod', repository === 'FyberLabs/s3r.ch');
  const history = aliases.filter(alias => alias !== 'latest').map(alias => `${acr}:site-promotion-${alias}-${version}`);
  assert.deepEqual(result.state.lockedTags, history);
  assert.deepEqual(result.state.copies, [...history, ...aliases.flatMap(alias => [`${image}:${alias}`, `${acr}:${alias}`])]);
  assert.match(result.state.notes, /\ntrigger: weekly\n/);
});

test('the owner cannot move production aliases before the ACR history tag is locked', () => {
  const result = workflowFixture('promote', { lockDenied: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /ACR tag lock denied/);
  assert.equal(result.state.copies.length, 1);
  assert.match(result.state.copies[0], /:site-promotion-/);
  assert.equal(result.state.notes, null);
});

test('missing signature or a wrong registry digest prevents all writes', () => {
  for (const options of [{ invalidSignature: true }, { badVersionTag: true }]) {
    const result = workflowFixture('promote', options);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(result.state.copies, []);
    assert.equal(result.state.notes, null);
  }
});


test('a failed ACR write retains the original production version on retry', () => {
  const result = workflowFixture('promote', { interrupted: 'legacy' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.state.notes, /from: 1\.2\.2\n/);
  assert.match(result.state.notes, /to: 1\.2\.3\n/);
  assert.doesNotMatch(result.state.notes, /hypermesh-promotion-pending/);
});


test('the first production version survives an interrupted registry write', () => {
  const result = workflowFixture('promote', { interrupted: 'first' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.state.notes, /from: 1\.2\.3\n/);
  assert.match(result.state.notes, /to: 1\.2\.3\n/);
  assert.doesNotMatch(result.state.notes, /hypermesh-promotion-pending/);
});


test('a qualified source outside current default-branch history cannot publish or promote', () => {
  for (const action of ['publish-version', 'promote']) {
    const result = workflowFixture(action, { divergent: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /outside the current default branch history/);
    assert.deepEqual(result.state.copies, []);
    assert.equal(result.state.notes, null);
  }
});


test('version publication resumes a candidate draft without promoting it', () => {
  const retry = workflowFixture('publish-version', { draft: true, noVersionTags: true });
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(retry.state.draftTag, null);
  assert.equal(retry.state.notes, null);
  assert.deepEqual(retry.state.copies, [`${image}:${version}`, `${acr}:${version}`]);
});


test('an edited pending note cannot authorize a production downgrade', () => {
  const result = workflowFixture('promote', { forgedPending: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /rollback requires a new higher patch/);
  assert.deepEqual(result.state.copies, []);
  assert.equal(result.state.notes, null);
});


test('a plan attestation cannot authenticate a newer-dated completion note', () => {
  const result = workflowFixture('promote', { forgedHistory: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /rollback requires a new higher patch/);
  assert.deepEqual(result.state.copies, []);
  assert.equal(result.state.notes, null);
});


test('an omitted release note cannot conceal the ACR promotion floor', () => {
  const result = workflowFixture('promote', { truncatedHistory: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /rollback on prod requires a new higher patch/);
  assert.deepEqual(result.state.copies, []);
  assert.equal(result.state.notes, null);
});


test('an unpromoted candidate sharing the incumbent digest does not block a different promotion', () => {
  const result = workflowFixture('promote', { unpromotedVersion: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.state.notes, /from: 1\.2\.2\n/);
  assert.match(result.state.notes, /to: 1\.2\.3\n/);
});

test('a newer promotion of the same digest on another release line leaves this line eligible', () => {
  const result = workflowFixture('promote', { otherPointer: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.state.notes, /pointer: 1\.2\n/);
  assert.match(result.state.notes, /from: 1\.2\.2\n/);
  assert.match(result.state.notes, /to: 1\.2\.3\n/);
});

test('a production promotion cannot move its minor alias back to an older patch', () => {
  const result = workflowFixture('promote', { minorAhead: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /rollback on 1\.2 requires a new higher patch/);
  assert.deepEqual(result.state.copies, []);
  assert.equal(result.state.notes, null);
});
