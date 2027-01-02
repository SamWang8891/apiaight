// APISIX answers the keys of map-form nodes in Lua table order, another one from one worker to the next
// (UPSTREAM-10; live: 5 orders in 60 reads of 5 unchanged nodes). Nothing on a page may move by that.
import { waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../../api/types';
import { resetReadOnlyKeys } from '../../api/write';
import { t } from '../../i18n';
import { resetApp } from '../../test/app';
import { main, openEditor, writesOf } from '../../test/editor';
import { json } from '../../test/fakeAdmin';

beforeAll(async () => {
  await import('../../upstream/SectionTab');
});
afterEach(() => {
  resetApp();
  resetReadOnlyKeys();
});

const HOSTS = ['a.test', 'b.test', 'c.test', 'd.test', 'e.test'];
const pool: Obj = { id: 'pool', name: 'pool', type: 'roundrobin', nodes: Object.fromEntries(HOSTS.map((host) => [`${host}:80`, 1])) };

/** An Admin API with these upstreams, each read's maps one key further round than the last. */
function server(list: Obj[]) {
  const state = { reads: 0, list };
  const answer = (value: Obj) => {
    const entries = Object.entries(value.nodes as Obj);
    const at = (++state.reads % (entries.length - 1)) + 1;
    return { key: `/apisix/upstreams/${String(value.id)}`, value: { ...value, nodes: Object.fromEntries([...entries.slice(at), ...entries.slice(0, at)]) }, modifiedIndex: 10, createdIndex: 1 };
  };
  const replies: Record<string, (req: { method: string; body?: unknown }) => Response> = {
    upstreams: () => json(200, { total: state.list.length, list: state.list.map(answer) }),
    'upstreams/pool': (req) => {
      if (req.method === 'PUT') state.list = [{ ...(req.body as Obj), id: 'pool' }];
      return json(200, answer(state.list[0] ?? {}));
    },
  };
  return { state, replies };
}

describe('map-form nodes, answered in another order by each read', () => {
  it('in the list, an upstream names the same nodes after a refresh that brings another upstream', async () => {
    const { state, replies } = server([pool]);
    const { user } = await openEditor('#/upstreams', { replies });
    const row = () => main().getByRole('link', { name: 'pool' }).closest('tr')?.textContent;
    await main().findByRole('link', { name: 'pool' });
    const before = row();
    expect(before).toContain('a.test:80b.test:80c.test:80');
    state.list = [{ ...pool, id: 'new', name: 'aaa-new' }, pool];
    await user.click(main().getByRole('button', { name: t('table.refresh') }));
    await main().findByRole('link', { name: 'aaa-new' });
    expect(row()).toBe(before);
  });

  it('in the editor, the rows stay where they are after a save', async () => {
    const { replies } = server([pool]);
    const { user, admin } = await openEditor('#/upstreams/pool?tab=nodes', { replies });
    await main().findByRole('heading', { level: 1, name: 'pool' });
    const locked = () => within(main().getByRole('table')).getAllByRole('row').slice(1).map((row) => row.querySelector('td')?.textContent);
    await waitFor(() => expect(locked()).toEqual(HOSTS));
    await user.keyboard('e');
    const hosts = () => HOSTS.map((_, i) => main().getByRole<HTMLInputElement>('textbox', { name: t('up.nodes.hostN', { n: i + 1 }) }).value);
    await waitFor(() => expect(hosts()).toEqual(HOSTS));
    await user.type(main().getByRole('spinbutton', { name: t('up.nodes.weightN', { n: 2 }) }), '0');
    await user.click(main().getByRole('button', { name: t('editor.save') }));
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    await waitFor(() => expect(locked()).toEqual(HOSTS));
  });
});
