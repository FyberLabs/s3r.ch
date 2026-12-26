import assert from 'node:assert/strict';
import test from 'node:test';
import { nextTag, validateLineChange } from './test-version.mjs';

test('increment only published numeric patches on the checked-in line', () => {
  const tags = ['v0.1.10', 'v0.1.9', 'v0.11.99', 'v0.1.099', 'v0.1.11-rc1', 'test-sha'];
  assert.equal(nextTag('0.1', tags, []), 'v0.1.11');
  assert.equal(nextTag('0.2', tags, []), 'v0.2.0');
});

test('retry the assigned version and reject ambiguous assignments', () => {
  assert.equal(nextTag('1.0', ['v1.0.99'], ['test-sha', 'v1.0.1']), 'v1.0.1');
  assert.throws(() => nextTag('1.0', [], ['v1.0.1', 'v1.0.2']));
  assert.throws(() => nextTag('1.0.0', [], []));
});

test('hotfix tags are not auto-selected for TEST allocation', () => {
  assert.equal(nextTag('0.1', ['v0.1.8', 'v0.1.9-hotfix.1'], []), 'v0.1.9');
  assert.equal(nextTag('0.1', ['v0.1.8'], ['v0.1.9-hotfix.1']), 'v0.1.9');
});

test('PRs can advance the release line while CI owns patches', () => {
  validateLineChange('0.1', '0.1', '0.1.505', '0.1.505');
  validateLineChange('0.1', '1.0', '0.1.505', '1.0.0');
  assert.throws(() => validateLineChange('0.1', '0.1', '0.1.505', '0.1.506'));
  assert.throws(() => validateLineChange('0.1', '0.0', '0.1.505', '0.0.0'));
});

test('rerunning an older merge keeps its patch after newer publications', () => {
  const tags = ['v0.1.313', 'v0.1.314', 'v0.1.315'];
  assert.equal(nextTag('0.1', tags, ['v0.1.314']), 'v0.1.314');
  assert.equal(nextTag('0.1', tags, []), 'v0.1.316');
});
