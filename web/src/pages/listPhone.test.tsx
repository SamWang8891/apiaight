import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { DEV_CONN, renderApp, resetApp, saveConnections } from '../test/app';

// A list page on a phone, with the app around it: what its cards open, and where the focus goes after.

const root = document.documentElement;
beforeEach(() => void (root.dataset.layout = 'phone'));
afterEach(() => {
  delete root.dataset.layout;
  resetApp();
});

const ROUTES: Obj[] = [
  { id: 'r1', name: 'alpha', uri: '/a', upstream_id: 'u1', status: 1 },
  { id: 'r2', name: 'beta', uri: '/b', upstream_id: 'u1' },
];
const UPSTREAM: Obj = { id: 'u1', name: 'backend', type: 'roundrobin', nodes: { '10.0.0.1:80': 1, '10.0.0.2:80': 1 } };

async function open() {
  saveConnections([DEV_CONN], DEV_CONN.id);
  const user = userEvent.setup();
  const app = renderApp({ hash: '#/routes', counts: {}, objects: { routes: ROUTES, upstreams: [UPSTREAM] } });
  await screen.findByRole('main');
  return { user, ...app };
}
const main = () => within(screen.getByRole('main'));
const more = (name: string) => main().findByRole('button', { name: t('table.actionsFor', { name }) });

async function remove(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await more(name));
  await user.click(await screen.findByRole('menuitem', { name: t('action.delete') }));
  return within(await screen.findByRole('alertdialog'));
}

describe('after a dialog opened from a card the focus is', () => {
  it('on the card’s ⋯ again when it was only looked at or declined', async () => {
    const { user } = await open();
    await user.click(await more('beta'));
    await user.click(await screen.findByRole('menuitem', { name: t('action.viewJson') }));
    const buttons = within(await screen.findByRole('dialog')).getAllByRole('button', { name: t('ui.close') });
    await user.click(buttons.at(-1) as HTMLElement);
    await waitFor(async () => expect(await more('beta')).toHaveFocus());
    await user.click((await remove(user, 'beta')).getByRole('button', { name: t('ui.cancel') }));
    await waitFor(async () => expect(await more('beta')).toHaveFocus());
  });

  it('on the first card’s ⋯ when its card is gone, and on the heading when none is left', async () => {
    const { user } = await open();
    const confirm = async (name: string) => user.click((await remove(user, name)).getAllByRole('button').find((b) => b.textContent?.startsWith('Delete')) as HTMLElement);
    await confirm('beta');
    await waitFor(() => expect(main().queryByRole('link', { name: 'beta' })).not.toBeInTheDocument());
    await waitFor(async () => expect(await more('alpha')).toHaveFocus());
    await confirm('alpha');
    await waitFor(() => expect(main().getByRole('heading', { level: 1, name: t('kind.routes.plural') })).toHaveFocus());
  });
});

describe('on a list page', () => {
  it('New is one word beside the title, and its whole name to a screen reader', async () => {
    await open();
    expect(await main().findByRole('link', { name: 'New Route' })).toHaveTextContent(/^New$/);
  });

  it('an upstream’s nodes are behind their count, and its name still leads to it', async () => {
    const { user } = await open();
    await user.pointer({ keys: '[TouchA]', target: (await main().findAllByRole('button', { name: t('cell.nodes', { count: 2 }) }))[0] as HTMLElement });
    expect(await screen.findAllByText('10.0.0.2:80')).not.toHaveLength(0);
    await user.click(main().getAllByRole('link', { name: 'backend' })[0] as HTMLElement);
    expect(await main().findByRole('heading', { level: 1, name: 'backend' })).toBeInTheDocument();
  });
});
