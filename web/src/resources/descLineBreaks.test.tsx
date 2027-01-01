// A description may be any text of up to 256 characters (APISIX, schema_def.lua desc_def), line breaks
// included. An <input> drops those, so the first key typed wrote a stored one back on one line.
import { screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Kind, Obj } from '../api/types';
import { renderTab } from '../test/tab';
import type { TabProps } from './registry';

const DESC = 'Public site.\nOwner: web team';

/** Each kind that has a description: its General tab, and what the tab needs in the draft. */
const TABS: [Kind, () => Promise<{ GeneralTab: ComponentType<TabProps> }>, Obj][] = [
  ['routes', () => import('./routes/bodies'), { id: 'x', uri: '/' }],
  ['services', () => import('./services/bodies'), { id: 'x' }],
  ['upstreams', () => import('./upstreams/GeneralTab'), { id: 'x', nodes: {} }],
  ['stream_routes', () => import('./stream_routes/bodies'), { id: 'x' }],
  ['consumers', () => import('./consumers/bodies'), { username: 'x' }],
  ['consumer_groups', () => import('./consumer_groups/bodies'), { id: 'x', plugins: {} }],
  ['credentials', () => import('./credentials/bodies'), { id: 'x' }],
  ['plugin_configs', () => import('./plugin_configs/bodies'), { id: 'x', plugins: {} }],
  ['protos', () => import('./protos/bodies'), { id: 'x' }],
  ['ssls', () => import('./ssls/bodies'), { id: 'x' }],
];

beforeAll(() => Promise.all(TABS.map(([, load]) => load())));

const box = () => [...document.querySelectorAll('textarea')].find((el) => el.value === DESC);

describe('a description of several lines', () => {
  it.each(TABS)('%s: keeps its line breaks through an edit, and shows them locked', async (kind, load, rest) => {
    const { GeneralTab } = await load();
    const tab = renderTab(kind, GeneralTab, { ...rest, desc: DESC }, () => []);
    const desc = box();
    expect(desc).toBeDefined();
    await tab.user.type(desc!, '!');
    expect(tab.value()).toMatchObject({ desc: `${DESC}!` });
    tab.unmount();
    renderTab(kind, GeneralTab, { ...rest, desc: DESC }, () => [], { locked: true });
    expect(screen.getByText((_, el) => el?.textContent === DESC && el.classList.contains('ro-value--block'))).toBeInTheDocument();
  });
});
