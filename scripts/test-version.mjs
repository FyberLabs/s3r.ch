import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const linePattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const tagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const hotfixPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-hotfix\.(0|[1-9]\d*)$/;

export function autoSelectableTag(tag) {
  return tagPattern.test(tag);
}

export function nextTag(line, tags, revisionTags) {
  if (!linePattern.test(line)) throw Error('Expected a MAJOR.MINOR release line');
  const onLine = tag => tagPattern.test(tag) && tag.startsWith('v' + line + '.');
  const assigned = revisionTags.filter(onLine).filter(tag => !hotfixPattern.test(tag));
  if (assigned.length > 1) throw Error('Multiple TEST versions assigned to this revision');
  if (assigned.length) return assigned[0];
  let patch = -1n;
  for (const tag of tags.filter(onLine).filter(tag => !hotfixPattern.test(tag))) {
    const number = BigInt(tag.split('.')[2]);
    if (number > patch) patch = number;
  }
  return 'v' + line + '.' + (patch + 1n);
}

export function validateLineChange(previous, line, previousPackage, currentPackage) {
  if (!linePattern.test(previous) || !linePattern.test(line)) throw Error('Expected MAJOR.MINOR');
  const [oldMajor, oldMinor] = previous.split('.').map(BigInt);
  const [major, minor] = line.split('.').map(BigInt);
  if (major < oldMajor || (major === oldMajor && minor < oldMinor)) {
    throw Error('The release line may only increase');
  }
  if (currentPackage !== previousPackage && (line === previous || currentPackage !== line + '.0')) {
    throw Error('Only change the package version to MAJOR.MINOR.0 with a new release line');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const line = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
  if (process.argv[2] === '--check-pr') {
    const base = process.env.BASE_SHA;
    if (!/^[0-9a-f]{40}$/.test(base ?? '')) throw Error('Expected the PR base commit');
    const baseFile = path => execFileSync('/usr/bin/git', ['show', base + ':' + path], { encoding: 'utf8' });
    const previousPackage = JSON.parse(baseFile('package.json')).version;
    // The first PR to introduce VERSION inherits the base package's release line.
    const tracked = execFileSync('/usr/bin/git', ['ls-tree', '--name-only', base, 'VERSION'], { encoding: 'utf8' });
    const previous = tracked.trim() ? baseFile('VERSION').trim() : previousPackage.split('.').slice(0, 2).join('.');
    validateLineChange(previous, line, previousPackage, JSON.parse(readFileSync('package.json')).version);
  } else {
    const tags = (...args) => execFileSync('/usr/bin/git', ['tag', '--list', ...args], { encoding: 'utf8' }).trim().split('\n');
    console.log(nextTag(line, tags(), tags('--points-at', 'HEAD')));
  }
}
