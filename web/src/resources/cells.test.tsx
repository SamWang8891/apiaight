import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { TooltipProvider } from '../ui';
import { TimeCell, UpstreamCell } from './cells';

const NOW = Date.UTC(2026, 10, 14, 12);

afterEach(() => vi.useRealTimers());

const cell = (epoch: unknown) =>
  render(
    <TooltipProvider>
      <TimeCell epoch={epoch} />
    </TooltipProvider>,
  ).container;

describe('TimeCell', () => {
  it('is a plain dash for what is no time: another type, or a number past the last date there is', () => {
    for (const epoch of [undefined, '1700000000', NaN, 1.7e15]) expect(cell(epoch), String(epoch)).toHaveTextContent(t('ui.empty'));
  });

  it('goes on counting while the list stays open', () => {
    vi.useFakeTimers({ now: NOW });
    const el = cell(NOW / 1000);
    expect(el).toHaveTextContent(t('time.justNow'));
    act(() => void vi.advanceTimersByTime(3_600_000));
    expect(el).toHaveTextContent(t('time.hours', { n: 1 }));
  });
});

describe('UpstreamCell', () => {
  it("the tooltip of an upstream's name follows its nodes, also from a list that has one address twice", async () => {
    const cellOf = (nodes: string[]) => (
      <MemoryRouter>
        <TooltipProvider>
          <UpstreamCell summary={{ source: 'upstream', refId: 'u1', label: 'web-pool', nodes }} />
        </TooltipProvider>
      </MemoryRouter>
    );
    const { rerender } = render(cellOf(['a:80', 'a:80']));
    await userEvent.hover(screen.getByRole('link', { name: 'web-pool' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('a:80a:80');
    rerender(cellOf(['b:80', 'a:80']));
    expect(screen.getByRole('tooltip').textContent).toBe('b:80a:80');
  });
});
