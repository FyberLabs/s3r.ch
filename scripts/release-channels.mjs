import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$(?![\s\S])/;
const DIGEST = /^sha256:[0-9a-f]{64}$(?![\s\S])/;
const STABLE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$(?![\s\S])/;
export function validateManifest(m, repository, channel, revision, tag) {
  if (!m || Object.keys(m).length !== 8 ||
      !["channel", "digest", "image", "repository", "revision", "schema", "tag", "test_run_id"].every(key => Object.prototype.propertyIsEnumerable.call(m, key)) ||
      m.schema !== 1 || m.repository !== repository || m.channel !== channel || !SHA.test(m.revision) ||
      (revision && m.revision !== revision) || m.tag !== tag || !DIGEST.test(m.digest) ||
      m.image !== `ghcr.io/${repository.toLowerCase()}` || (typeof m.test_run_id !== 'string' || !/^[1-9]\d*$(?![\s\S])/.test(m.test_run_id)) ||
      (channel === 'test' ? tag !== `test-${m.revision}` : channel !== 'prod' || !STABLE.test(tag))) throw Error('Invalid release manifest');
  return m;
}
export function validTestRun(run, revision) {
  return run.head_sha === revision && run.head_branch === 'master' &&
    ['push', 'workflow_dispatch'].includes(run.event) && run.conclusion === 'success' &&
    run.path?.split('@')[0] === '.github/workflows/deploy.yml' && run.name === 'Deploy test';
}
export function signedByTestRun(results, m) {
  const prefix = `https://github.com/${m.repository}/actions/runs/${m.test_run_id}/attempts/`;
  return results.some(row => {
    const id = row.verificationResult?.statement?.predicate?.runDetails?.metadata?.invocationId;
    return typeof id === 'string' && id.startsWith(prefix) && /^[1-9][0-9]*$(?![\s\S])/.test(id.slice(prefix.length));
  });
}
export function compareTags(a, b) {
  if (!STABLE.test(a) || !STABLE.test(b)) throw Error('Stable release tags required');
  const x = a.slice(1).split('.').map(BigInt), y = b.slice(1).split('.').map(BigInt);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
export function minorLine(stableTag) {
  if (!STABLE.test(stableTag)) throw Error('Stable release tags required');
  const [, major, minor] = stableTag.match(/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  return `${major}.${minor}`;
}
/** Tags a promotion of vX.Y.Z publishes. The patch tag is always included.
 * X.Y moves when this patch is the newest on that line. prod moves
 * only when no newer stable release exists. */
export function promotionAliases(stableTag, releaseTags) {
  if (!STABLE.test(stableTag)) throw Error('Stable release tags required');
  const names = [stableTag.slice(1)];
  const line = minorLine(stableTag);
  const newerPatch = releaseTags.some((tag) => STABLE.test(tag) && minorLine(tag) === line && compareTags(tag, stableTag) > 0);
  if (!newerPatch) names.push(line);
  const newerRelease = releaseTags.some((tag) => STABLE.test(tag) && compareTags(tag, stableTag) > 0);
  if (!newerRelease) names.push('prod');
  return names;
}
const ghApi = resource => JSON.parse(execFileSync('gh', ['api', resource], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024,
  env: { ...process.env, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' },
}));
// Stable tags are authorized separately. Never create or retarget one here.
export function requireStableTag(m, read = ghApi) {
  if (m.channel !== 'prod' || !STABLE.test(m.tag) || !SHA.test(m.revision)) throw Error('Stable manifest required');
  let object = read(`repos/${m.repository}/git/ref/tags/${m.tag}`).object;
  for (let depth = 0; object?.type === 'tag' && depth < 10; depth++) {
    if (!SHA.test(object.sha)) throw Error('Invalid annotated tag');
    object = read(`repos/${m.repository}/git/tags/${object.sha}`).object;
  }
  if (object?.type !== 'commit' || object.sha !== m.revision) throw Error('Stable tag does not identify the tested revision');
}
export function releaseTargetArgs(m) {
  // Supplying an old --target can require workflow-write permission even when
  // the tag already exists. Verify the existing tag instead; TEST creates its
  // automatic tag at the exact candidate revision as before.
  return m.channel === 'prod' ? ['--verify-tag', '--latest=false'] : ['--target', m.revision, '--prerelease'];
}
function main() {
  throw Error('Per-merge GitHub release records were removed; default-branch merges publish semver image tags directly');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error(`Release channel operation failed: ${error.message}`); process.exitCode = 1; }
}
