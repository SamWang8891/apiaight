import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { AdminClient } from '../api/client';
import { ClientProvider } from '../api/hooks';
import { t } from '../i18n';
import { fakeAdmin, html502, json, type FakeAdminOptions } from '../test/fakeAdmin';
import { TooltipProvider } from '../ui';
import { Sidebar } from './Sidebar';

const clients: QueryClient[] = [];
afterEach(() => {
  for (const qc of clients.splice(0)) qc.clear();
});

function renderSidebar(opts: FakeAdminOptions, path = '/routes') {
  const { fetch } = fakeAdmin(opts);
  const client = new AdminClient({ id: 'c', name: 'c', baseUrl: 'http://apisix.test:9180' }, fetch);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const router = createMemoryRouter([{ path: '*', element: <Sidebar /> }], { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <ClientProvider client={client}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </ClientProvider>
    </QueryClientProvider>,
  );
}

const nav = () => within(screen.getByRole('navigation', { name: t('shell.nav') }));

describe('Sidebar', () => {
  it('ends with the versions: this app’s, as package.json has it, and the connected APISIX’s once it answers', async () => {
    renderSidebar({ counts: {} });
    const versionOf = (name: string) => screen.getByText(name, { selector: 'dt' }).nextElementSibling;
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    expect(versionOf(t('app.name'))).toHaveTextContent(new RegExp(`^${version.replaceAll('.', '\\.')}$`));
    expect(versionOf(t('shell.apisix'))).toHaveTextContent(t('ui.empty'));
    await waitFor(() => expect(versionOf(t('shell.apisix'))).toHaveTextContent(/^3\.20\.0$/));
  });

  it('lists the kinds in their groups and order, with counts from the list lengths', async () => {
    renderSidebar({ counts: { routes: 10, stream_routes: 1, upstreams: 2, consumers: 3, protos: 1 } });
    await waitFor(() => expect(nav().getByRole('link', { name: `${t('kind.routes.plural')} 10` })).toBeInTheDocument());
    await waitFor(() => expect(nav().getByRole('link', { name: `${t('kind.protos.plural')} 1` })).toBeInTheDocument());
    expect(nav().getByRole('link', { name: `${t('kind.consumers.plural')} 3` })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: `${t('kind.services.plural')} 0` })).toBeInTheDocument();

    const groups = nav().getAllByRole('list');
    const names = [t('nav.traffic'), t('nav.access'), t('nav.plugins'), t('nav.other')];
    expect(groups).toHaveLength(names.length);
    groups.forEach((g, i) => expect(g).toHaveAccessibleName(names[i]));
    const labels = groups.map((g) =>
      within(g).getAllByRole('link').map((a) => a.querySelector('.shell-nav__label')?.textContent),
    );
    expect(labels).toEqual([
      ['Routes', 'Stream Routes', 'Services', 'Upstreams'],
      ['Consumers', 'Consumer Groups', 'SSL Certificates', 'Secrets'],
      ['Global Rules', 'Plugin Configs', 'Plugin Metadata'],
      ['Protos'],
    ]);
    // There is no Credentials entry: credentials live under their consumer.
    expect(nav().queryByText(t('kind.credentials.plural'))).toBeNull();
  });

  it('shows the logo, as decoration, before the app name in the brand link', () => {
    renderSidebar({});
    const brand = screen.getByRole('link', { name: t('shell.home') });
    const logo = brand.querySelector(':scope > img');
    expect(logo).toHaveAttribute('alt', '');
    expect(logo).toHaveAttribute('src', expect.stringMatching(/logo.*\.png$/));
    expect(logo).toHaveAttribute('width', '22');
    expect(logo).toHaveAttribute('height', '22');
    expect(logo?.nextSibling?.textContent).toBe(t('app.name'));
    expect(within(brand).getByText(t('app.name'))).toBeInTheDocument();
    expect(within(brand).queryByRole('img')).toBeNull();
  });

  it('shows … while a count loads', () => {
    renderSidebar({});
    expect(nav().getByRole('link', { name: `${t('kind.routes.plural')} …` })).toBeInTheDocument();
  });

  it('marks the current kind, also on its editor pages', async () => {
    renderSidebar({}, '/upstreams/u1');
    const link = nav().getByRole('link', { name: /^Upstreams/ });
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('link', { name: /^Routes/ })).not.toHaveAttribute('aria-current');
    await waitFor(() => expect(link).toHaveAccessibleName(`${t('kind.upstreams.plural')} 2`));
  });

  it('hides a kind this APISIX does not support', async () => {
    renderSidebar({
      replies: { stream_routes: () => json(400, { error_msg: 'stream mode is disabled, can not add stream routes' }) },
    });
    await waitFor(() => expect(nav().queryByText(t('kind.stream_routes.plural'))).toBeNull());
    expect(nav().getByRole('link', { name: /^Routes/ })).toBeInTheDocument();
  });

  // Task 16b item 66: a refusal that is not APISIX's own "not here" leaves the kind shown, its count marked failed.
  it('keeps a kind whose list answers 429 or a proxy page: not known is not "off"', async () => {
    renderSidebar({
      replies: {
        stream_routes: () => json(429, { error_msg: 'too many requests' }),
        protos: () => new Response('<html>404</html>', { status: 404, headers: { 'Content-Type': 'text/html' } }),
      },
    });
    const stream = nav().getByRole('link', { name: new RegExp(`^${t('kind.stream_routes.plural')}`) });
    await waitFor(() => expect(stream.querySelector('.shell-nav__count--error')).not.toBeNull());
    await waitFor(() => expect(nav().getByRole('link', { name: /^Protos/ }).querySelector('.shell-nav__count--error')).not.toBeNull());
    await waitFor(() => expect(nav().getByRole('link', { name: `${t('kind.routes.plural')} 10` })).toBeInTheDocument());
    expect(nav().getByRole('link', { name: new RegExp(`^${t('kind.stream_routes.plural')}`) })).toBeInTheDocument();
  });

  it('marks a count that failed, and keeps the rest', async () => {
    renderSidebar({ replies: { upstreams: html502 } });
    const upstreams = nav().getByRole('link', { name: /^Upstreams/ });
    await waitFor(() => expect(upstreams.querySelector('.shell-nav__count--error')).not.toBeNull());
    expect(upstreams).toHaveAccessibleName(`${t('kind.upstreams.plural')} ${t('shell.countFailed', { error: 'HTTP 502: not an APISIX Admin API response' })}`);
    await waitFor(() => expect(nav().getByRole('link', { name: `${t('kind.routes.plural')} 10` })).toBeInTheDocument());
  });
});
