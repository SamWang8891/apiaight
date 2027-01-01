import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Menu } from './Menu';

// A finger that lands on a menu's button may be starting to scroll: on a phone the menu opens with the tap's
// end, not with its beginning.

const root = document.documentElement;
const onSelect = vi.fn();

function open() {
  render(<Menu trigger={<Button aria-label="Actions">…</Button>} items={[{ id: 'edit', label: 'Edit', onSelect }]} />);
  return { user: userEvent.setup(), button: screen.getByRole('button', { name: 'Actions' }) };
}
const menu = () => screen.queryByRole('menu');

beforeEach(() => void (root.dataset.layout = 'phone'));
afterEach(() => void delete root.dataset.layout);

describe('a menu on a phone', () => {
  it('opens as a finger lifts, and closes with the next tap on its button', async () => {
    const { user, button } = open();
    await user.pointer({ keys: '[TouchA>]', target: button });
    expect(menu()).toBeNull();
    await user.pointer({ keys: '[/TouchA]', target: button });
    expect(menu()).toBeInTheDocument();
    await user.pointer({ keys: '[TouchA]', target: button });
    expect(menu()).toBeNull();
  });

  it('stays closed when the finger scrolls: the browser then takes the press back, and no click comes', async () => {
    const { user, button } = open();
    await user.pointer({ keys: '[TouchA>]', target: button });
    button.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }));
    expect(menu()).toBeNull();
  });

  it('opens with a mouse and with the keyboard as on a desktop', async () => {
    const { user, button } = open();
    await user.pointer({ keys: '[MouseLeft>]', target: button });
    expect(menu()).toBeInTheDocument();
    await user.pointer({ keys: '[/MouseLeft]', target: button });
    expect(menu()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(menu()).toBeNull();
    button.focus();
    await user.keyboard('{Enter}');
    expect(menu()).toBeInTheDocument();
  });

  it('opens with a click that no press came before, as a screen reader makes one', async () => {
    const { button } = open();
    button.click();
    expect(await screen.findByRole('menu')).toBeInTheDocument();
  });
});

it('elsewhere a menu opens as the press begins, a finger’s too', async () => {
  delete root.dataset.layout;
  const { user, button } = open();
  await user.pointer({ keys: '[TouchA>]', target: button });
  expect(menu()).toBeInTheDocument();
});
