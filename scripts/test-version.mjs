import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const linePattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const tagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function nextTag(line, tags, revisionTags) {
  if (!linePattern.test(line)) throw Error('Expected a MAJOR.MINOR release line');
  const onLine = tag => tagPattern.test(tag) && tag.startsWith('v' + line + '.');
  const assigned = revisionTags.filter(onLine);
  if (assigned.length > 1) throw Error('Multiple TEST versions assigned to this revision');
  if (assigned.length) return assigned[0];
  let patch = -1n;
  for (const tag of tags.filter(onLine)) {
    const number = BigInt(tag.split('.')[2]);
    if (number > patch) patch = number;
  }
  return 'v' + line + '.' + (patch + 1n);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const line = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
  const tags = (...args) => execFileSync('git', ['tag', '--list', ...args], { encoding: 'utf8' }).trim().split('\n');
  console.log(nextTag(line, tags(), tags('--points-at', 'HEAD')));
}
