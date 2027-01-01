import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Badge, Segmented, Tooltip, TooltipProvider } from './index';

const root = document.documentElement;
const phone = () => (root.dataset.layout = 'phone');
afterEach(() => {
  delete root.dataset.layout;
});

const tip = () => screen.queryByRole('tooltip');

/** A finger's tap: what a touch screen sends, the mouse events it makes up and the click included. */
const tapOn = (user: ReturnType<typeof userEvent.setup>, target: Element) => user.pointer([{ keys: '[TouchA>]', target }, { keys: '[/TouchA]' }]);

function setup(tap?: boolean) {
  const onRow = vi.fn<(prevented: boolean) => void>();
  render(
    <TooltipProvider>
      <div onClick={(e) => onRow(e.defaultPrevented)}>
        <Tooltip content="a, b, c" tap={tap}>
          <button type="button">+3</button>
        </Tooltip>
        <Tooltip content="2027-01-02 09:30:05" tap={tap}>
          <time>4m ago</time>
        </Tooltip>
      </div>
      <p>elsewhere</p>
    </TooltipProvider>,
  );
  return { user: userEvent.setup(), onRow, more: screen.getByText('+3'), time: screen.getByText('4m ago') };
}

describe('a tooltip with `tap`, on a phone', () => {
  beforeEach(phone);

  it('opens with a tap, and a second one closes it', async () => {
    const { user, more } = setup(true);
    await tapOn(user, more);
    expect(tip()).toHaveTextContent('a, b, c');
    expect(more).toHaveAccessibleDescription('a, b, c');
    await tapOn(user, more);
    expect(tip()).toBeNull();
    await tapOn(user, more);
    expect(tip()).toHaveTextContent('a, b, c');
  });

  it('closes with a tap elsewhere, and on another one, which then opens', async () => {
    const { user, more, time } = setup(true);
    await tapOn(user, more);
    await tapOn(user, screen.getByText('elsewhere'));
    expect(tip()).toBeNull();
    await tapOn(user, more);
    await tapOn(user, time);
    expect(screen.getAllByRole('tooltip')).toHaveLength(1);
    expect(tip()).toHaveTextContent('2027-01-02 09:30:05');
  });

  it('closes as the page scrolls, with a tap on the tooltip itself, and with Escape', async () => {
    const { user, more } = setup(true);
    await tapOn(user, more);
    fireEvent.scroll(document);
    expect(tip()).toBeNull();
    await tapOn(user, more);
    await tapOn(user, tip() as HTMLElement);
    expect(tip()).toBeNull();
    await tapOn(user, more);
    await user.keyboard('{Escape}');
    expect(tip()).toBeNull();
  });

  it('marks the tap as taken, so what the trigger sits in (a card) does not act on it too', async () => {
    const { user, more, onRow } = setup(true);
    await tapOn(user, more);
    expect(onRow).toHaveBeenLastCalledWith(true);
    await tapOn(user, more);
    expect(onRow).toHaveBeenLastCalledWith(true);
  });

  it('makes a trigger that is no control one: a button by name, for the keyboard too', async () => {
    const { user, time } = setup(true);
    expect(screen.getByRole('button', { name: '4m ago' })).toBe(time);
    await user.tab();
    await user.tab();
    expect(time).toHaveFocus();
    expect(tip()).toHaveTextContent('2027-01-02 09:30:05');
    await user.keyboard('{Enter}');
    expect(tip()).toBeNull();
    await user.keyboard(' ');
    expect(tip()).toHaveTextContent('2027-01-02 09:30:05');
  });

  it('is read out: a tooltip a tap opened sits in a live region', async () => {
    const { user, more } = setup(true);
    await tapOn(user, more);
    expect(tip()?.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('leaves a mouse (a narrow window) its ways: it hovers, and a click closes', async () => {
    const { user, more } = setup(true);
    await user.hover(more);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('a, b, c');
    await user.click(more);
    expect(tip()).toBeNull();
  });

  it('without `tap`, a tap opens nothing (a control’s own name needs no tooltip)', async () => {
    const { user, more, time, onRow } = setup();
    await tapOn(user, more);
    await tapOn(user, time);
    expect(tip()).toBeNull();
    expect(onRow).toHaveBeenLastCalledWith(false);
    expect(time).not.toHaveAttribute('role');
    expect(time).not.toHaveAttribute('tabindex');
  });
});

describe('a tooltip with `tap`, on a desktop', () => {
  it('is what it is without: a tap or a click opens nothing, hovering does, and the trigger stays what it was', async () => {
    const { user, more, time, onRow } = setup(true);
    await tapOn(user, more);
    await user.click(time);
    expect(tip()).toBeNull();
    expect(onRow).toHaveBeenLastCalledWith(false);
    expect(time).not.toHaveAttribute('role');
    expect(time).not.toHaveAttribute('tabindex');
    await user.hover(more);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('a, b, c');
    expect(tip()?.closest('[aria-live]')).toBeNull();
  });
});

describe('a badge with a reason (`title`)', () => {
  const why = 'This APISIX does not know the plugin';
  const badge = (
    <TooltipProvider>
      <Badge tone="warn" title={why}>
        Unknown
      </Badge>
      <Badge tone="ok">Enabled</Badge>
    </TooltipProvider>
  );

  it('on a phone: a button that shows it, without the title no touch screen shows', async () => {
    phone();
    render(badge);
    const trigger = screen.getByRole('button', { name: 'Unknown' });
    expect(trigger).not.toHaveAttribute('title');
    await tapOn(userEvent.setup(), trigger);
    expect(tip()).toHaveTextContent(why);
    // One with nothing to say is no button.
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('on a desktop: its title, as ever', () => {
    render(badge);
    expect(screen.getByTitle(why)).toHaveTextContent('Unknown');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('where no tooltips are (a control around it, the Connect page): its title', () => {
    phone();
    render(
      <Badge tone="warn" title={why}>
        Unknown
      </Badge>,
    );
    expect(screen.getByTitle(why)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('a disabled choice with a reason (Segmented)', () => {
  it('on a phone says it with a tap, and is not chosen', async () => {
    phone();
    const onChange = vi.fn();
    render(
      <TooltipProvider>
        <Segmented label="Send to" value="nodes" onChange={onChange} options={[{ value: 'nodes', label: 'Nodes' }, { value: 'service', label: 'Service', disabled: true, reason: 'Choose a service above' }]} />
      </TooltipProvider>,
    );
    await tapOn(userEvent.setup(), screen.getByRole('radio', { name: 'Service' }));
    expect(tip()).toHaveTextContent('Choose a service above');
    expect(onChange).not.toHaveBeenCalled();
  });
});
