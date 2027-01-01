import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import type { Item } from '../api/types';
import { t } from '../i18n';
import type { ColumnDef } from '../resources/registry';
import { ctxOf, itemOf } from '../test/ctx';
import { renderWithProviders } from '../test/providers';
import { DataTable } from './DataTable';

// Going back to a list shows the page it was left at, as it does the place on that page (the router's
// part) and the search and filters (the URL's).

afterEach(() => localStorage.clear());

const COLUMNS: ColumnDef[] = [{ id: 'name', header: 'Name', accessor: (item) => item.value.name, defaultVisible: true }];
const ITEMS: Item[] = Array.from({ length: 240 }, (_, i) => itemOf(`r${i + 1}`, { name: `route-${i + 1}` }));

/** A list at /routes and another at /services; an object's page anywhere else. */
function App({ stateKey }: { stateKey?: string }) {
  const { pathname } = useLocation();
  if (pathname !== '/routes' && pathname !== '/services') return <h1>{pathname}</h1>;
  return <DataTable key={pathname} kind={pathname === '/routes' ? 'routes' : 'services'} columns={COLUMNS} ctx={ctxOf()} rowActions={() => []} items={ITEMS} stateKey={stateKey} />;
}

function open(stateKey?: string, path = '/routes') {
  const user = userEvent.setup();
  return { user, ...renderWithProviders(<App stateKey={stateKey} />, { path, counts: {} }) };
}

const pageIs = (page: number, count = 5) => expect(screen.getByText(t('table.page.of', { page, count }))).toBeInTheDocument();
const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole('button', { name: t(name) }));
const firstRow = () => within(screen.getByRole('table')).getAllByRole('link')[0] as HTMLElement;

describe('the page a list was left at', () => {
  it('is there again when one goes back to it, and a list opened anew starts at its first', async () => {
    const { user, router } = open();
    await press(user, 'table.page.next');
    await press(user, 'table.page.next');
    pageIs(3);
    await user.click(screen.getByRole('link', { name: 'route-101' }));
    expect(screen.getByRole('heading', { name: '/routes/r101' })).toBeInTheDocument();
    await act(() => router.navigate(-1));
    pageIs(3);
    expect(firstRow()).toHaveTextContent('route-101');

    await act(() => router.navigate('/services'));
    pageIs(1);
    await act(() => router.navigate('/routes'));
    pageIs(1);
    await act(() => router.navigate(-2));
    pageIs(3);
  });

  it('goes with what was listed: the same search, and not another order', async () => {
    const { user, router } = open(undefined, '/routes?q=route-1');
    await press(user, 'table.page.next');
    pageIs(2, 3);
    await user.click(firstRow());
    await act(() => router.navigate(-1));
    expect(screen.getByRole('searchbox')).toHaveValue('route-1');
    pageIs(2, 3);
    // Sorted another way, page 2 holds other rows.
    await user.click(screen.getByRole('button', { name: 'Name' }));
    pageIs(1, 3);
    await user.click(firstRow());
    await act(() => router.navigate(-1));
    pageIs(1, 3);
  });

  it('is the one last shown: back on the first page, the first', async () => {
    const { user, router } = open();
    await press(user, 'table.page.last');
    pageIs(5);
    await press(user, 'table.page.first');
    await user.click(firstRow());
    await act(() => router.navigate(-1));
    pageIs(1);
  });

  it('is each entry’s own where two in a row show the same list', async () => {
    const { user, router } = open();
    await press(user, 'table.page.next');
    pageIs(2);
    // The list's own link in the sidebar leaves the list as it is.
    await act(() => router.navigate('/routes'));
    pageIs(2);
    await press(user, 'table.page.last');
    pageIs(5);
    await act(() => router.navigate(-1));
    pageIs(2);
    await act(() => router.navigate(1));
    pageIs(5);
  });

  it('holds for a list inside an editor too', async () => {
    const { user, router } = open('services.routes');
    await press(user, 'table.page.next');
    await user.click(firstRow());
    await act(() => router.navigate(-1));
    pageIs(2);
  });
});
