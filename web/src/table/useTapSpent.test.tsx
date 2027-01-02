import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTapSpent } from './useTapSpent';

const root = document.documentElement;
afterEach(() => {
  delete root.dataset.layout;
});

/** A page with a link, and something open over it that a press beside it closes. */
function setup({ phone = true }: { phone?: boolean } = {}) {
  if (phone) root.dataset.layout = 'phone';
  const state = { open: true };
  const pressed = vi.fn();
  function Page() {
    useTapSpent((on) => state.open && on.closest('[role=listbox]') === null);
    return (
      <>
        <button onClick={pressed}>Under it</button>
        <div role="listbox">
          <button onClick={pressed}>In it</button>
        </div>
      </>
    );
  }
  render(<Page />);
  const tap = (name: string) => {
    const at = screen.getByRole('button', { name });
    fireEvent.pointerDown(at);
    // Closed as the press begins, as a blur or the tooltip's own listener does.
    if (name === 'Under it') state.open = false;
    fireEvent.click(at);
  };
  return { state, pressed, tap };
}

describe('a tap on a phone that closes what is open over the cards', () => {
  it('presses nothing under it; the next one does', () => {
    const { pressed, tap } = setup();
    tap('Under it');
    expect(pressed).not.toHaveBeenCalled();
    tap('Under it');
    expect(pressed).toHaveBeenCalledOnce();
  });

  it('on what is open itself is its own', () => {
    const { pressed, tap } = setup();
    tap('In it');
    expect(pressed).toHaveBeenCalledOnce();
  });

  it.each([
    ['that became a scroll', () => fireEvent.pointerCancel(screen.getByText('Under it'))],
    ['held too long to be a tap', () => {}],
  ])('a press %s has no click, and takes none from the next tap', (_, end) => {
    const { state, pressed, tap } = setup();
    fireEvent.pointerDown(screen.getByText('Under it'));
    end();
    state.open = false;
    tap('Under it');
    expect(pressed).toHaveBeenCalledOnce();
  });

  it('on a desktop nothing changes', () => {
    const { pressed, tap } = setup({ phone: false });
    tap('Under it');
    expect(pressed).toHaveBeenCalledOnce();
  });
});
