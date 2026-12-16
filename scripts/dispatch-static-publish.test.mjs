import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FIND_LIMIT_MS, INTERVAL_MS, INFRA_REPOSITORY, WATCH_LIMIT_MS,
  dispatchAndWatch, refreshScope, requestFor,
} from './dispatch-static-publish.mjs';

const revision = 'a'.repeat(40);
const token = 'ghs_static_dispatch_secret_value';
const env = { GH_TOKEN: token, DISPATCH_REVISION: revision, DISPATCH_RUN_ID: '4242', DISPATCH_TAG: 'v1.2.3' };

function workflows(text) {
  return {
    deploy: text.includes('name: Deploy test'),
    release: text.includes('name: Release'),
  };
}

test('deploy and release dispatches stay on the infra static workflows', () => {
  const testRequest = requestFor('test', env);
  const releaseRequest = requestFor('release', env);
  const reconcileRequest = requestFor('reconcile', env);
  assert.equal(testRequest.workflow, 's3rch-test-static.yml');
  assert.equal(releaseRequest.workflow, 's3rch-prod-static.yml');
  assert.equal(reconcileRequest.workflow, 's3rch-test-static.yml');
  assert.equal(testRequest.inputs.revision, revision);
  assert.equal(testRequest.inputs.source_run_id, '4242');
  assert.equal(releaseRequest.inputs.tag, 'v1.2.3');
  assert.equal(reconcileRequest.inputs.revision, '');
  assert.equal(reconcileRequest.inputs.source_run_id, '');
  assert.equal(testRequest.inputs.dispatch_title, testRequest.title);
  assert.notEqual(testRequest.title, requestFor('test', env).title);
  assert.match(testRequest.title, /^static-test-4242-[0-9a-f-]{36}$/);
  assert.match(releaseRequest.title, /^static-release-v1\.2\.3-4242-[0-9a-f-]{36}$/);
  assert.equal(JSON.stringify(testRequest).includes(token), false);
  for (const bad of [{ ...env, DISPATCH_REVISION: 'main' }, { ...env, DISPATCH_RUN_ID: '0' }, { ...env, DISPATCH_TAG: 'latest' }]) {
    assert.throws(() => requestFor(bad.DISPATCH_REVISION === 'main' ? 'test' : bad.DISPATCH_TAG === 'latest' ? 'release' : 'test', bad));
  }
  assert.throws(() => requestFor('release', { ...env, DISPATCH_TAG: 'v1.2' }));
  assert.throws(() => requestFor('other', env));
});

test('a failed or missing infra run fails within the wait and omits the token', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(JSON.stringify(options.body ?? '').includes(token), false);
    if (url.endsWith('/dispatches')) return { ok: true, status: 204, text: async () => '' };
    if (url.includes('/runs?')) return { ok: true, status: 200, text: async () => '' };
    throw Error(token);
  };
  let now = 0;
  await assert.rejects(
    dispatchAndWatch('test', env, fetchImpl, async () => { now = FIND_LIMIT_MS + 1; }, () => now),
    (error) => {
      assert.match(error.message, new RegExp(`did not start within ${FIND_LIMIT_MS / 1000}s`));
      assert.equal(error.message.includes(token), false);
      return true;
    },
  );
  assert.equal(calls[0].url, `https://api.github.com/repos/${INFRA_REPOSITORY}/actions/workflows/s3rch-test-static.yml/dispatches`);
  assert.equal(JSON.parse(calls[0].options.body).ref, 'main');

  let dispatched = '';
  const failing = async (url, options) => {
    if (url.endsWith('/dispatches')) {
      dispatched = JSON.parse(options.body).inputs.dispatch_title;
      return { ok: true, status: 204, text: async () => '' };
    }
    if (url.includes('/runs?')) {
      const previous = { id: 6, display_title: 'static-release-v1.2.3-4242-11111111-1111-4111-8111-111111111111', status: 'completed', conclusion: 'success', created_at: new Date().toISOString(), html_url: 'https://github.com/FyberLabs/infra/actions/runs/6' };
      const current = { id: 7, display_title: dispatched, status: 'completed', conclusion: 'failure', html_url: 'https://github.com/FyberLabs/infra/actions/runs/7' };
      return { ok: true, status: 200, text: async () => JSON.stringify({ workflow_runs: [previous, current] }) };
    }
    throw Error(token);
  };
  await assert.rejects(
    dispatchAndWatch('release', env, failing, async () => {}, () => 0),
    /Infra static publish failed \(failure\) for https:\/\/github.com\/FyberLabs\/infra\/actions\/runs\/7/,
  );
});

test('an unfinished infra run fails at the watch bound', async () => {
  let now = 0;
  let dispatched = '';
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/dispatches')) {
      dispatched = JSON.parse(options.body).inputs.dispatch_title;
      return { ok: true, status: 204, text: async () => '' };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 8, workflow_runs: [{ id: 8, display_title: dispatched, status: 'in_progress' }], status: 'in_progress', conclusion: null }) };
  };
  await assert.rejects(
    dispatchAndWatch('reconcile', env, fetchImpl, async () => { now = WATCH_LIMIT_MS + INTERVAL_MS; }, () => now),
    new RegExp(`still in_progress within ${WATCH_LIMIT_MS / 1000}s`),
  );

  now = 0;
  const refresh = {
    ...env, DISPATCH_RUN_ATTEMPT: '1', DISPATCH_CHANNEL_DIGEST: 'sha256:' + 'b'.repeat(64),
  };
  await assert.rejects(
    dispatchAndWatch('refresh', refresh, fetchImpl, async () => { now = 12 * 60 * 1000 + INTERVAL_MS; }, () => now),
    /still in_progress within 720s/,
  );
});

test('success waits until the infra run completes', async () => {
  let polls = 0;
  let dispatched = '';
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/dispatches')) {
      dispatched = JSON.parse(options.body).inputs.dispatch_title;
      return { ok: true, status: 204, text: async () => '' };
    }
    polls += 1;
    const done = polls > 1;
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 9, status: done ? 'completed' : 'in_progress', conclusion: done ? 'success' : null, html_url: 'https://example.invalid/9', workflow_runs: [{ id: 9, display_title: dispatched, status: done ? 'completed' : 'in_progress', conclusion: done ? 'success' : null }] }) };
  };
  assert.equal(await dispatchAndWatch('test', env, fetchImpl, async () => {}, () => 0), 9);
});

test('TEST retains Infra static dispatch and a tag does not dispatch production', () => {
  const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.equal(workflows(deploy).deploy, true);
  assert.match(deploy, /actions\/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc/);
  assert.match(deploy, /repositories: infra\r?\n\s+permission-actions: write/);
  assert.match(deploy, /vars\.S3RCH_STATIC_DISPATCH_APP_ID/);
  assert.match(deploy, /secrets\.S3RCH_STATIC_DISPATCH_APP_PRIVATE_KEY/);
  assert.doesNotMatch(deploy, /BEGIN OPENSSH|ghp_/);
  assert.match(deploy, /node scripts\/dispatch-static-publish\.mjs test/);
  assert.match(deploy, /\n  static:\r?\n    needs: build-image/);
  assert.doesNotMatch(release, /dispatch-static-publish|S3RCH_STATIC_DISPATCH|site-release\.mjs promote/);
});

test('TEST release credentials are repository scoped and isolated from deployment and static dispatch', () => {
  const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const job = name => deploy.split('\n  ' + name + ':')[1].split(/^  [\w-]+:/m)[0];
  assert.match(job('publish'), /needs: build-image/);
  assert.doesNotMatch(job('publish'), /needs\.deploy|actions\/checkout|uses: \.\//);
  for (const name of ['version', 'publish']) {
    assert.match(job(name), /runs-on: ubuntu-latest/);
    assert.match(job(name), /repositories: s3r\.ch/);
  }
  for (const name of ['static', 'deploy', 'build-image', 'smoke']) {
    assert.doesNotMatch(job(name), /TEST_PUBLICATION_APP_PRIVATE_KEY/);
  }
});

test('TEST refresh dispatch binds the exact attempt and current channel digest', () => {
  const revision = 'a'.repeat(40);
  const digest = 'sha256:' + 'b'.repeat(64);
  const env = {
    DISPATCH_RUN_ID: '123', DISPATCH_RUN_ATTEMPT: '2',
    DISPATCH_REVISION: revision, DISPATCH_CHANNEL_DIGEST: digest,
  };
  const request = requestFor('refresh', env);
  assert.equal(request.workflow, 's3rch-test-refresh.yml');
  assert.deepEqual(request.inputs, {
    source_run_id: '123', source_run_attempt: '2', source_revision: revision,
    channel_digest: digest, dispatch_title: request.title,
  });
  assert.throws(() => requestFor('refresh', {...env, DISPATCH_CHANNEL_DIGEST: 'test'}));
});

test('the VM observer verifies web and peer after the reusable rollout', async () => {
  const observed = { name: 'Verify the web identity store and Gun peer on the public VM route',
    status: 'completed', conclusion: 'success' };
  const job = { name: 'observe', conclusion: 'success', steps: [observed] };
  const fetchJobs = async () => Response.json({jobs: [job]});
  assert.equal(await refreshScope(4242, token, fetchJobs), 'web-and-peer');
  observed.conclusion = 'skipped';
  await assert.rejects(refreshScope(4242, token, fetchJobs));
});

test('web-only verification needs a completed marker from the successful Infra refresh job', async () => {
  const marker = { name: 'Confirm declared web-only TEST routing', status: 'completed', conclusion: 'success' };
  const jobs = (steps, conclusion = 'success') => async (url) => {
    assert.equal(url, 'https://api.github.com/repos/FyberLabs/infra/actions/runs/4242/jobs?filter=latest&per_page=100');
    return Response.json({ jobs: [{ name: 'refresh', conclusion, steps }] });
  };
  assert.equal(await refreshScope(4242, token, jobs([marker])), 'web-only');
  assert.equal(await refreshScope(4242, token, jobs([])), 'web-and-peer');
  assert.equal(await refreshScope(4242, token, jobs([{ ...marker, conclusion: 'skipped' }])), 'web-and-peer');
  await assert.rejects(refreshScope(4242, token, jobs([marker], 'failure')), /did not report success/);
});

test('only a successful supersession marker skips the owner deployment', async () => {
  const marker = { name: 'Confirm superseded TEST publication', status: 'completed', conclusion: 'success' };
  const jobs = (steps, conclusion = 'success') => async () =>
    Response.json({ jobs: [{ name: 'refresh', conclusion, steps }] });
  assert.equal(await refreshScope(4242, token, jobs([marker])), 'superseded');
  assert.equal(await refreshScope(4242, token, jobs([{ ...marker, conclusion: 'skipped' }])), 'web-and-peer');
  await assert.rejects(refreshScope(4242, token, jobs([marker], 'failure')), /did not report success/);
  const webOnly = { ...marker, name: 'Confirm declared web-only TEST routing' };
  await assert.rejects(refreshScope(4242, token, jobs([marker, webOnly])), /conflicting outcomes/);
});
