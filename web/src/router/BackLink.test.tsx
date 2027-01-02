import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { BackLink } from './BackLink';

const root = document.documentElement;
afterEach(() => {
  delete root.dataset.layout;
  vi.unstubAllGlobals();
});

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`at ${pathname}${search}`}</p>;
}

/** An object's page opened from `from`, with its link back to `to`. Returns the app's history. */
function openFrom(from: string, { to = '/routes', phone = true, base = window.location.href.split('#')[0], known = true }: { to?: string; phone?: boolean; base?: string; known?: boolean } = {}) {
  if (phone) root.dataset.layout = 'phone';
  const entries = [{ url: 'http://elsewhere.test/' }, { url: `${base}#${from}` }, { url: `${base}#/routes/r1?tab=plugins` }];
  if (known) vi.stubGlobal('navigation', { currentEntry: { index: 2 }, entries: () => entries });
  const page = (
    <>
      <Where />
      <BackLink to={to} className="back">
        Back
      </BackLink>
    </>
  );
  const router = createMemoryRouter([{ path: '*', element: page }], { initialEntries: [from, '/routes/r1?tab=plugins'], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  return router;
}
const link = () => screen.getByRole('link', { name: 'Back' });

describe('a link back to the list an object is in', () => {
  it('on a phone goes back to the list as it was left, when that is what was shown before', async () => {
    const router = openFrom('/routes?q=api&f.plugin=cors');
    expect(link()).toHaveAttribute('href', '/routes');
    expect(link()).toHaveClass('back');
    fireEvent.click(link());
    await waitFor(() => expect(screen.getByText('at /routes?q=api&f.plugin=cors')).toBeInTheDocument());
    expect(router.state.historyAction).toBe('POP');
  });

  it('asks for what it names in the address too: a consumer’s Credentials, not its other tabs', async () => {
    const to = '/consumers/jo%20e?tab=credentials';
    openFrom('/consumers/jo%20e?tab=credentials&x=1', { to });
    fireEvent.click(link());
    await waitFor(() => expect(screen.getByText(/^at .*x=1$/)).toBeInTheDocument());
  });

  it.each<[string, string, Parameters<typeof openFrom>[1]]>([
    ['another list was shown before', '/upstreams?q=api', {}],
    ['another tab was', '/consumers/jo?tab=general', { to: '/consumers/jo?tab=credentials' }],
    ['another app at this address was', '/routes?q=api', { base: 'http://localhost:3000/other/' }],
    ['the browser can’t tell', '/routes?q=api', { known: false }],
    ['it is a desktop', '/routes?q=api', { phone: false }],
  ])('is a link like any other when %s', async (_, from, options) => {
    const router = openFrom(from, options);
    fireEvent.click(link());
    await waitFor(() => expect(router.state.historyAction).toBe('PUSH'));
    expect(router.state.location.pathname + router.state.location.search).toBe(options?.to ?? '/routes');
  });

  it('with a key held is the browser’s (a new tab)', () => {
    const router = openFrom('/routes?q=api');
    // jsdom can't follow a link: only that the app doesn't either.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    link().addEventListener('click', (e) => e.preventDefault(), { once: true });
    link().dispatchEvent(click);
    expect(router.state.location.pathname).toBe('/routes/r1');
  });
});
