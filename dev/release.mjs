// What a push to main releases, for .github/workflows/release.yml (tested by dev/release.test.mjs).
//
// The version is the "version" of web/package.json, x.y.z; its release is the git tag v<x.y.z>, the
// GitHub release of that tag and the image tags x.y.z, x.y, x and latest. A version whose tag exists
// is not released again (a push that does not bump the version releases nothing), and a version below
// the latest release is refused: it would move the image's latest tag backwards.
//
//   node dev/release.mjs        prints version=, tag=, release=true|false (and minor=, major=, or reason=)
//
// Bump the version with: cd web && npm version <x.y.z> --no-git-tag-version (package-lock.json too).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** x.y.z: three numbers, none with a leading zero. */
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** A release's tag: v and its version. */
const RELEASE_TAG = /^v((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))$/;

const numbers = (version) => version.split('.').map(Number);

/** Negative, zero or positive as version `a` is below, equal to or above `b`. */
function compare(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * @param {string} version the version in web/package.json
 * @param {string[]} tags the repository's tags (any; those that are not vX.Y.Z are not releases)
 */
export function releasePlan(version, tags) {
  if (typeof version !== 'string' || !VERSION.test(version)) {
    throw new Error(`web/package.json's version must be x.y.z (three numbers, e.g. 1.0.0), not ${JSON.stringify(version)}`);
  }
  const tag = `v${version}`;
  if (tags.includes(tag)) {
    return { release: false, version, tag, reason: `${tag} is already released: bump the version in web/package.json to release` };
  }
  const released = tags.map((t) => RELEASE_TAG.exec(t)?.[1]).filter((v) => v !== undefined);
  const latest = released.sort(compare).at(-1);
  if (latest !== undefined && compare(version, latest) < 0) {
    throw new Error(`${version} is below the latest release, v${latest}: web/package.json's version must be above it`);
  }
  const [major, minor] = numbers(version);
  return { release: true, version, tag, minor: `${major}.${minor}`, major: `${major}` };
}

/** The tag names in `git ls-remote --tags` output. */
export function tagsOf(lsRemote) {
  return lsRemote
    .split('\n')
    .map((line) => line.split('\t')[1])
    .filter((ref) => ref?.startsWith('refs/tags/'))
    .map((ref) => ref.slice('refs/tags/'.length));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { version } = JSON.parse(readFileSync(`${root}web/package.json`, 'utf8'));
  // The remote's tags, not the local ones: a clone's may be stale.
  const tags = tagsOf(execFileSync('git', ['ls-remote', '--tags', '--refs', 'origin'], { cwd: root, encoding: 'utf8' }));
  const plan = releasePlan(version, tags);
  for (const [key, value] of Object.entries(plan)) console.log(`${key}=${value}`);
}
