// Property test of the SNI lookup (resolve.ts sslForHost): random lists of SSLs and random hosts,
// made of few labels so that they collide, against the SNI router's walk written out plainly (one
// pass over every path, no index). That walk gave the same answers as APISIX 3.20's own
// resty.radixtree and radixtree_sni.lua on 24,000 such pairs, but where several certificates are
// level, which only APISIX's load order tells apart.
import { describe, expect, it } from 'vitest';
import type { Item, Obj } from '../api/types';
import { ctxOf, itemOf } from '../test/ctx';
import { prng } from '../test/prng';
import { servedToClients, sniList, sslForHost } from './resolve';

const SEED = 20270102;
const LISTS = 1500;
const HOSTS = 12;

const reversed = (text: string): string => [...text].reverse().join('');

/** The ids of the certificates the router may present for `host`, in the list's order. */
function walk(host: string, ssls: Item[]): string[] {
  const wanted = host.startsWith('*') ? `\u0000${host.slice(1)}` : host;
  const name = reversed(wanted.replace(/\.$/, '').toLowerCase());
  const served = ssls.filter((item) => servedToClients(item.value)).map((item) => ({ item, paths: sniList(item.value).map(reversed) }));
  const wildcard = (path: string): string | undefined => (path.endsWith('*') ? path.slice(0, -1) : undefined);
  let level = served.filter(({ paths }) => paths.includes(name));
  if (level.length === 0) {
    const longest = Math.max(-1, ...served.flatMap(({ paths }) => paths.map(wildcard).filter((p) => p !== undefined && name.startsWith(p)).map((p) => p?.length ?? -1)));
    level = served.filter(({ paths }) => paths.some((path) => wildcard(path)?.length === longest && name.startsWith(path.slice(0, -1))));
  }
  return level
    .filter(({ item, paths }) => {
      const noDotFrom = (path: string) => !name.slice(path.length - 1).includes('.');
      const single = !Array.isArray(item.value.snis) || item.value.snis.length === 0;
      return single ? paths[0] === '*' || noDotFrom(paths[0] ?? '') : paths.some((path) => path === name || noDotFrom(path));
    })
    .map(({ item }) => item.id);
}

describe('the SNI lookup gives what the router\'s walk over every certificate gives (property, seeded)', () => {
  it(`${LISTS} lists, ${HOSTS} hosts each, seed ${SEED}`, () => {
    const { int, pick } = prng(SEED);
    const label = () => pick(['a', 'b', 'aa', 'com', 'x-y', 'B']);
    const name = () => Array.from({ length: 1 + int(4) }, label).join('.');
    const sni = (): string => `${pick(['', '', '*.', '*'])}${name()}${pick(['', '', '', '.'])}`;
    const ssl = (): Obj => ({
      ...pick<Obj>([{}, { type: 'server' }, { type: 'server' }, { type: 'client' }]),
      ...pick<Obj>([{}, { status: 1 }, { status: 1 }, { status: 0 }]),
      ...(int(3) === 0 ? { sni: pick(['*', sni(), sni(), sni()]) } : { snis: Array.from({ length: 1 + int(3) }, () => pick(['*', sni(), sni(), sni(), sni()])) }),
    });
    let [found, shared] = [0, 0];
    for (let i = 0; i < LISTS; i++) {
      const ssls = Array.from({ length: 1 + int(7) }, (_, n) => itemOf(`s${n}`, ssl()));
      const ctx = ctxOf({ ssls });
      for (let j = 0; j < HOSTS; j++) {
        const host = `${pick(['', '', '', '*.'])}${name()}${pick(['', '', '', '.'])}`;
        const match = sslForHost(host, ctx);
        const ids = match ? [match.item.id, ...match.shared.map((item) => item.id)] : [];
        expect(ids, `${host} in ${JSON.stringify(ssls.map((item) => item.value))}`).toEqual(walk(host, ssls));
        if (ids.length > 0) found += 1;
        if (ids.length > 1) shared += 1;
      }
    }
    // The inputs reach what they are for: hosts with a certificate, and with several level ones.
    expect(found).toBeGreaterThan(LISTS);
    expect(shared).toBeGreaterThan(LISTS / 10);
  });
});
