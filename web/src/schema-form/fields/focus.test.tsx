import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeEntry } from './focus';

afterEach(() => vi.restoreAllMocks());

describe('removeEntry: where the focus goes when an entry is removed from a list', () => {
  function List() {
    const [entries, setEntries] = useState(['a', 'b', 'c']);
    return (
      <>
        {entries.map((entry, i) => (
          <button
            key={entry}
            type="button"
            className="remove"
            onClick={(e) =>
              removeEntry(e, i, {
                edit: () => setEntries(entries.filter((other) => other !== entry)),
                removes: () => document.querySelectorAll<HTMLElement>('.remove'),
                adds: () => document.querySelector<HTMLElement>('.add'),
              })
            }
          >
            {`Remove ${entry}`}
          </button>
        ))}
        <button type="button" className="add">
          Add
        </button>
      </>
    );
  }
  const button = (name: string) => screen.getByRole('button', { name });

  it('to the Remove that came in its place, else to the last one, else to what adds an entry', async () => {
    const user = userEvent.setup();
    render(<List />);
    await user.click(button('Remove b'));
    expect(button('Remove c')).toHaveFocus();
    await user.click(button('Remove c'));
    expect(button('Remove a')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(button('Add')).toHaveFocus();
  });

  it('a key brings the page along, a mouse or a finger leaves it where it is', async () => {
    const user = userEvent.setup();
    render(<List />);
    button('Remove a').focus();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await user.keyboard('{Enter}');
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });
    await user.click(button('Remove b'));
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  });
});
