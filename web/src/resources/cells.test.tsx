import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { TooltipProvider } from '../ui';
import { TimeCell } from './cells';

const NOW = Date.UTC(2026, 10, 14, 12);

afterEach(() => vi.useRealTimers());

const cell = (epoch: unknown) =>
  render(
    <TooltipProvider>
      <TimeCell epoch={epoch} />
    </TooltipProvider>,
  ).container;

describe('TimeCell', () => {
  it('goes on counting while the list stays open', () => {
    vi.useFakeTimers({ now: NOW });
    const el = cell(NOW / 1000);
    expect(el).toHaveTextContent(t('time.justNow'));
    act(() => void vi.advanceTimersByTime(3_600_000));
    expect(el).toHaveTextContent(t('time.hours', { n: 1 }));
  });
});
