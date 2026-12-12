// node --test 'dev/*.test.mjs': what a push to main releases (dev/release.mjs, run by
// .github/workflows/release.yml): the version in web/package.json, as the tag v<version>, unless
// that tag exists already.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releasePlan, tagsOf } from './release.mjs';

test('a version not tagged yet is released, with the image tags it moves', () => {
  assert.deepEqual(releasePlan('1.0.0', []), { release: true, version: '1.0.0', tag: 'v1.0.0', minor: '1.0', major: '1' });
});

test('the next version after earlier releases is released', () => {
  assert.deepEqual(releasePlan('1.2.0', ['v1.0.0', 'v1.1.3']), { release: true, version: '1.2.0', tag: 'v1.2.0', minor: '1.2', major: '1' });
});

test('a version already tagged is not released again', () => {
  const plan = releasePlan('1.1.3', ['v1.0.0', 'v1.1.3']);
  assert.equal(plan.release, false);
  assert.equal(plan.tag, 'v1.1.3');
  assert.match(plan.reason, /v1\.1\.3 is already released/);
  assert.match(plan.reason, /web\/package\.json/);
});

test('versions are compared as numbers, not as text', () => {
  assert.equal(releasePlan('1.10.0', ['v1.9.0']).release, true);
  assert.equal(releasePlan('10.0.0', ['v9.99.99']).release, true);
  assert.throws(() => releasePlan('1.9.1', ['v1.10.0']), /below the latest release, v1\.10\.0/);
});

test('a version below the latest release is refused: it would move latest backwards', () => {
  assert.throws(() => releasePlan('1.0.1', ['v1.0.0', 'v1.2.0']), /1\.0\.1 is below the latest release, v1\.2\.0/);
  assert.throws(() => releasePlan('0.9.0', ['v1.0.0']), /below the latest release, v1\.0\.0/);
});

test('tags that are not vX.Y.Z are not releases', () => {
  assert.equal(releasePlan('1.0.0', ['latest', 'v2', 'v2.0', 'v2.0.0-rc.1', '2.0.0', 'nightly']).release, true);
});

test('a version that is not x.y.z is refused', () => {
  for (const version of ['1.0', 'v1.0.0', '1.0.0-rc.1', '01.0.0', '1.0.0 ', '', undefined]) {
    assert.throws(() => releasePlan(version, []), /x\.y\.z/, String(version));
  }
});

test("tagsOf reads git ls-remote's tag lines", () => {
  const out = 'a1b2\trefs/tags/v1.0.0\nc3d4\trefs/tags/v1.1.0\ne5f6\trefs/tags/v1.1.0^{}\n';
  assert.deepEqual(tagsOf(out), ['v1.0.0', 'v1.1.0', 'v1.1.0^{}']);
  assert.deepEqual(tagsOf(''), []);
});
