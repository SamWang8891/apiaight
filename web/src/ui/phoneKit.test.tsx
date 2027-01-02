import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { tapTwice } from '../test/phone';
import { followTaps } from './doubleTap';
import { Button, ConfirmDialog, Dialog, Input, KeyValueInput, Menu, NumberInput, Select, TagInput, type MenuItem, type Option, type SelectProps } from './index';
import { followLayout } from './phone';

// What the kit does otherwise on a phone (ui/phone.ts). How it looks there is measured in e2e/phone-shell.spec.ts.

beforeAll(followTaps);
beforeEach(() => {
  document.documentElement.dataset.layout = 'phone';
});
afterEach(() => {
  delete document.documentElement.dataset.layout;
  vi.unstubAllGlobals();
});

/** Turns the phone: a stand-in for the layout's media query, which starts as a phone's. */
function phoneToTurn() {
  const listeners = new Set<() => void>();
  const query = { matches: true, addEventListener: (_: string, listener: () => void) => listeners.add(listener) };
  vi.stubGlobal('matchMedia', () => query);
  followLayout();
  return (phone: boolean) =>
    act(() => {
      query.matches = phone;
      for (const listener of listeners) listener();
    });
}

const shield = () => document.querySelector<HTMLElement>('.ui-shield');
/** A tap beside what is open. */
const tapBeside = (user: ReturnType<typeof userEvent.setup>) => {
  const target = shield();
  if (!target) throw new Error('nothing lies under the open list');
  return user.pointer({ keys: '[TouchA]', target });
};

describe('Menu', () => {
  function setup(items?: MenuItem[]) {
    const onSelect = vi.fn();
    const under = vi.fn();
    render(
      <>
        <button type="button" onClick={under}>
          A card
        </button>
        <Menu trigger={<Button>Actions</Button>} items={items ?? [{ id: 'dup', label: 'Duplicate', onSelect }]} />
      </>,
    );
    return { user: userEvent.setup(), onSelect, under, trigger: screen.getByRole('button', { name: 'Actions' }) };
  }

  it('a tap beside it closes it and presses nothing else; focus is back on its button', async () => {
    const { user, trigger, under } = setup();
    await user.pointer({ keys: '[TouchA]', target: trigger });
    await tapBeside(user);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(shield()).toBeNull();
    expect(under).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(trigger).toHaveFocus());
  });

  it('an item does what it says and closes it', async () => {
    const { user, trigger, onSelect } = setup();
    await user.pointer({ keys: '[TouchA]', target: trigger });
    await user.pointer({ keys: '[TouchA]', target: screen.getByRole('menuitem', { name: 'Duplicate' }) });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(shield()).toBeNull();
  });

  it('on the desktop nothing lies under it', async () => {
    document.documentElement.dataset.layout = 'desktop';
    const { user, trigger } = setup();
    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(shield()).toBeNull();
  });

  it('a click that no pointer made (voice control, a screen reader) always counts, also after a mouse whose own one never came', async () => {
    const { user, trigger } = setup();
    // The press opens it; the layer that comes up under the pointer then takes the release, and its click.
    await user.pointer({ keys: '[MouseLeft>]', target: trigger });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.pointer({ keys: '[/MouseLeft]', target: document.body });
    act(() => trigger.click());
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });
});

const schemes: Option[] = ['http', 'https', 'grpc', 'grpcs'].map((s) => ({ value: s, label: s }));

function Scheme(props: Partial<SelectProps>) {
  const [value, setValue] = useState<string | undefined>('https');
  return <Select label="Scheme" options={schemes} value={value} onChange={setValue} {...props} />;
}

describe('Select', () => {
  const trigger = () => screen.getByRole('combobox', { name: 'Scheme' });

  const filter = () => screen.getByRole('textbox', { name: t('ui.select.search') });
  const list = () => screen.getByRole('listbox', { name: 'Scheme' });
  const tap = (user: ReturnType<typeof userEvent.setup>, target = trigger()) => user.pointer({ keys: '[TouchA]', target });

  it.each(['{Enter}', ' '])('with a filter, opened by touch: the list has focus, not the filter, so that no keyboard covers the list before one asks for it (and %j chooses)', async (choose) => {
    const user = userEvent.setup();
    render(<Scheme searchable />);
    await tap(user);
    expect(list()).toHaveFocus();
    // The list takes the keys a keyboard sends it there.
    await user.keyboard(`{ArrowDown}${choose}`);
    expect(trigger()).toHaveTextContent('grpc');
    expect(trigger()).toHaveFocus();
  });

  it('so it is when its label is tapped', async () => {
    const user = userEvent.setup();
    render(<Scheme searchable />);
    await tap(user, screen.getByText('Scheme', { selector: 'label' }));
    expect(list()).toHaveFocus();
  });

  it.each<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>]>([
    ['a mouse', (user) => user.click(trigger())],
    ['Enter', (user) => user.type(trigger(), '{Enter}', { skipClick: true })],
    ['an arrow key', (user) => user.type(trigger(), '{ArrowDown}', { skipClick: true })],
  ])('opened with %s, the filter has focus, as on the desktop', async (_how, openIt) => {
    const user = userEvent.setup();
    render(<Scheme searchable />);
    // What was touched before it does not count.
    await tap(user);
    await user.keyboard('{Escape}');
    await openIt(user);
    expect(filter()).toHaveFocus();
    await user.keyboard('grp{Enter}');
    expect(trigger()).toHaveTextContent('grpc');
  });

  it('opened by touch, what is typed goes to the filter', async () => {
    const user = userEvent.setup();
    render(<Scheme searchable />);
    await tap(user);
    await user.keyboard('grp');
    expect(filter()).toHaveFocus();
    expect(filter()).toHaveValue('grp');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['grpc', 'grpcs']);
  });

  it('Tab and Shift+Tab move between its filter, its close button and the list', async () => {
    const user = userEvent.setup();
    render(<Scheme searchable />);
    await tap(user);
    const round = [list(), filter(), screen.getByRole('button', { name: t('ui.close') }), list()];
    for (const next of round.slice(1)) {
      await user.tab();
      expect(next).toHaveFocus();
    }
    for (const next of round.reverse().slice(1)) {
      await user.tab({ shift: true });
      expect(next).toHaveFocus();
    }
  });

  it('filters, and closes with a button of its own, its value as it was', async () => {
    const user = userEvent.setup();
    render(<Scheme searchable />);
    await user.click(trigger());
    await user.type(screen.getByRole('textbox', { name: t('ui.select.search') }), 'grp');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['grpc', 'grpcs']);
    await user.click(screen.getByRole('button', { name: t('ui.close') }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger()).toHaveTextContent('https');
    expect(trigger()).toHaveFocus();
  });

  it('a tap beside the list only closes it', async () => {
    const user = userEvent.setup();
    render(<Scheme />);
    await user.click(trigger());
    await tapBeside(user);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(shield()).toBeNull();
  });

  it('on the desktop the filter has focus, with no close button', async () => {
    document.documentElement.dataset.layout = 'desktop';
    const user = userEvent.setup();
    render(<Scheme searchable />);
    await user.click(trigger());
    expect(screen.getByRole('textbox', { name: t('ui.select.search') })).toHaveFocus();
    expect(screen.queryByRole('button', { name: t('ui.close') })).toBeNull();
    expect(shield()).toBeNull();
  });
});

describe('KeyValueInput', () => {
  function Labels({ initial }: { initial: Record<string, string> }) {
    const [value, setValue] = useState(initial);
    return <KeyValueInput label="Labels" value={value} onChange={setValue} />;
  }
  const keyInput = (n: number) => screen.getByRole('textbox', { name: t('ui.kv.keyN', { n }) });
  const valueInput = (n: number) => screen.getByRole('textbox', { name: t('ui.kv.valueN', { n }) });

  it('names both fields of every entry where one sees it; a tap on the name goes to the field', async () => {
    const user = userEvent.setup();
    render(<Labels initial={{ env: 'prod', team: 'platform' }} />);
    expect(screen.getAllByText(t('ui.kv.key'), { selector: 'label' })).toHaveLength(2);
    const values = screen.getAllByText(t('ui.kv.value'), { selector: 'label' });
    expect(values).toHaveLength(2);
    await user.click(values[1] as HTMLElement);
    expect(valueInput(2)).toHaveFocus();
  });

  it('adds an entry after the last one, and goes to its key', async () => {
    const user = userEvent.setup();
    render(<Labels initial={{ env: 'prod' }} />);
    const add = screen.getByRole('button', { name: t('ui.kv.add') });
    expect(valueInput(1).compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(add);
    expect(keyInput(2)).toHaveFocus();
  });

  it('removes an entry with the button at its top, which comes before its fields', async () => {
    const user = userEvent.setup();
    render(<Labels initial={{ env: 'prod', team: 'platform' }} />);
    const remove = screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) });
    expect(remove.compareDocumentPosition(keyInput(1)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(remove);
    expect(keyInput(1)).toHaveValue('team');
    expect(screen.queryByRole('textbox', { name: t('ui.kv.keyN', { n: 2 }) })).toBeNull();
  });

  it('removing an entry kept over a change from outside gives back the newer one first, and the button keeps focus', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const at = (value: Record<string, string>) => <KeyValueInput label="Labels" value={value} onChange={onChange} />;
    const { rerender } = render(at({ env: 'prod', team: 'core' }));
    await user.clear(keyInput(1));
    await user.type(keyInput(1), 'team');
    rerender(at({ env: 'prod', team: 'theirs' }));
    const remove = screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) });
    await user.click(remove);
    expect(keyInput(1)).toHaveValue('env');
    expect(valueInput(1)).toHaveValue('prod');
    expect(screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) })).toHaveFocus();
  });

  it('a masked value has its name too, and is typed as it is', async () => {
    const user = userEvent.setup();
    render(<KeyValueInput label="Headers" value={{ Authorization: 'Bearer abc' }} onChange={() => {}} secret={(key) => key === 'Authorization'} />);
    const field = screen.getByLabelText(t('ui.kv.valueN', { n: 1 }));
    expect(field).toHaveAttribute('type', 'password');
    expect(field).not.toHaveAttribute('placeholder');
    expect(field).toHaveAttribute('autocapitalize', 'none');
    await user.click(screen.getByText(t('ui.kv.value'), { selector: 'label' }));
    expect(field).toHaveFocus();
  });

  it('turning the phone keeps the field being typed in, its text and its focus', async () => {
    const turn = phoneToTurn();
    const user = userEvent.setup();
    render(<Labels initial={{ env: 'prod' }} />);
    const field = valueInput(1);
    await user.type(field, 'uction');
    turn(false);
    expect(screen.queryByText(t('ui.kv.value'), { selector: 'label' })).toBeNull();
    expect(valueInput(1)).toBe(field);
    expect(field).toHaveFocus();
    expect(field).toHaveValue('production');
    turn(true);
    expect(valueInput(1)).toBe(field);
    expect(field).toHaveFocus();
  });
});

describe('what an on-screen keyboard is told', () => {
  it('a number that may be negative gets a keyboard with a minus: an iPhone’s keypad has none', () => {
    render(
      <>
        <NumberInput label="Priority" integer value={0} onChange={() => {}} />
        <NumberInput label="Offset" min={-5} value={0} onChange={() => {}} />
        <NumberInput label="Port" integer min={1} value={80} onChange={() => {}} />
        <NumberInput label="Timeout" min={0} value={6} onChange={() => {}} />
      </>,
    );
    const mode = (name: string) => screen.getByRole('spinbutton', { name }).getAttribute('inputmode');
    expect([mode('Priority'), mode('Offset'), mode('Port'), mode('Timeout')]).toEqual(['text', 'text', 'numeric', 'decimal']);
  });

  it('on the desktop a number field stays as it was', () => {
    document.documentElement.dataset.layout = 'desktop';
    render(<NumberInput label="Priority" integer value={0} onChange={() => {}} />);
    expect(screen.getByRole('spinbutton')).toHaveAttribute('inputmode', 'numeric');
  });

  it('hosts, ids, keys and values are typed as they are: no capital first letter, no correction', () => {
    render(
      <>
        <Input label="Host" mono value="" onChange={() => {}} />
        <Input label="Admin key" secret value="" onChange={() => {}} />
        <TagInput label="Hosts" value={[]} onChange={() => {}} />
        <KeyValueInput label="Labels" value={{ env: 'prod' }} onChange={() => {}} />
      </>,
    );
    const fields = [screen.getByLabelText('Host'), screen.getByLabelText('Admin key'), ...screen.getAllByRole('textbox').slice(1)];
    expect(fields.length).toBeGreaterThanOrEqual(5);
    for (const field of fields) {
      expect(field, field.outerHTML).toHaveAttribute('autocapitalize', 'none');
      expect(field, field.outerHTML).toHaveAttribute('autocorrect', 'off');
    }
  });
});

describe('a double tap on Remove, where the next entry comes up under the finger', () => {
  function Page() {
    const [labels, setLabels] = useState<Record<string, string>>({ a: '1', b: '2', c: '3', d: '4', e: '5' });
    const [hosts, setHosts] = useState(['a.test', 'b.test', 'c.test', 'd.test', 'e.test']);
    return (
      <>
        <KeyValueInput label="Labels" value={labels} onChange={setLabels} />
        <TagInput label="Hosts" value={hosts} onChange={setHosts} />
        <output>{`${Object.keys(labels).join()} ${hosts.map((host) => host[0]).join()}`}</output>
      </>
    );
  }
  const entry = () => screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) });
  const tag = () => screen.getAllByRole('button', { name: /test$/ })[0]!;
  const left = () => screen.getByRole('status').textContent;

  it('takes one entry, and one tag', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await tapTwice(user, entry);
    await tapTwice(user, tag, 400);
    expect(left()).toBe('b,c,d,e b,c,d,e');
  });

  it('on the last entry adds none either: on a phone Add comes up there', async () => {
    const user = userEvent.setup();
    render(<Page />);
    const there = [screen.getByRole('button', { name: t('ui.kv.remove', { n: 5 }) }), screen.getByRole('button', { name: t('ui.kv.add') })];
    await tapTwice(user, () => there.shift()!);
    expect(left()).toBe('a,b,c,d a,b,c,d,e');
    expect(screen.getAllByRole('button', { name: /^Remove entry/ })).toHaveLength(4);
  });

  it('a mouse’s clicks and a key’s take one each, however quick', async () => {
    const user = userEvent.setup();
    render(<Page />);
    for (const there of [entry, tag]) {
      await user.click(there());
      await user.click(there());
      there().focus();
      await user.keyboard('{Enter}{Enter}');
    }
    expect(left()).toBe('e e');
  });
});

describe('TagInput', () => {
  function Hosts() {
    const [value, setValue] = useState<string[]>([]);
    return <TagInput label="Hosts" value={value} onChange={setValue} validate={(tag) => (/^[a-z.]+$/.test(tag) ? undefined : `${tag} is no host`)} />;
  }
  const box = () => screen.getByRole('textbox', { name: 'Hosts' });
  const tags = () => screen.queryAllByRole('button', { name: /^Remove / }).map((b) => b.getAttribute('aria-label'));

  // Android's keyboards send no key for a character, only the text with it in.
  it('a comma that arrives as text adds the tag before it, as the key does', () => {
    render(<Hosts />);
    fireEvent.change(box(), { target: { value: 'a.com,' } });
    expect(tags()).toEqual(['Remove a.com']);
    expect(box()).toHaveValue('');
  });

  it('one after a tag that is refused leaves the text there, with the reason', () => {
    render(<Hosts />);
    fireEvent.change(box(), { target: { value: 'A b,' } });
    expect(tags()).toEqual([]);
    expect(box()).toHaveValue('A b');
    expect(screen.getByText('A b is no host')).toBeInTheDocument();
  });

  it('a comma alone adds nothing', () => {
    render(<Hosts />);
    fireEvent.change(box(), { target: { value: ',' } });
    expect(tags()).toEqual([]);
    expect(box()).toHaveValue('');
  });
});

describe('Dialog', () => {
  it('one for the whole screen has its title for screen readers only: the bar is its content’s', () => {
    const body = (
      <div>
        <input aria-label="Find" autoFocus />
        <button type="button">Leave</button>
      </div>
    );
    const { rerender } = render(
      <Dialog open onClose={vi.fn()} title="Search" fullScreen>
        {body}
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Search' });
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Leave']);
    expect(within(dialog).getByRole('textbox', { name: 'Find' })).toHaveFocus();
    rerender(
      <Dialog open onClose={vi.fn()} title="Search">
        {body}
      </Dialog>,
    );
    expect(within(dialog).getByRole('button', { name: t('ui.close') })).toBeInTheDocument();
  });

  it('on the desktop the same one has its bar', () => {
    document.documentElement.dataset.layout = 'desktop';
    render(
      <Dialog open onClose={vi.fn()} title="Search" fullScreen>
        <p>Found</p>
      </Dialog>,
    );
    expect(screen.getByRole('button', { name: t('ui.close') })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Search' })).not.toHaveClass('ui-dialog--full');
  });

  const noop = () => {};

  it('takes focus itself as it opens, not its Close button; a field that asks for focus keeps it, and a question starts on Cancel', () => {
    const { rerender } = render(
      <Dialog open onClose={noop} title="Add a node">
        <Input label="Host" value="" onChange={noop} />
      </Dialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Add a node' })).toHaveFocus();
    rerender(
      <Dialog key="2" open onClose={noop} title="Add a node">
        <Input label="Host" autoFocus value="" onChange={noop} />
      </Dialog>,
    );
    expect(screen.getByRole('textbox', { name: 'Host' })).toHaveFocus();
    rerender(<ConfirmDialog open title="Delete it?" confirmLabel="Delete" onConfirm={noop} onCancel={noop} />);
    expect(screen.getByRole('button', { name: t('ui.cancel') })).toHaveFocus();
  });

  it('a question takes no answer from the second tap of a double one that lands on its action; any other counts at once', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>Delete…</Button>
          <ConfirmDialog open={open} title="Delete it?" confirmLabel="Delete" onConfirm={onConfirm} onCancel={() => setOpen(false)} />
        </>
      );
    }
    render(<Page />);
    const tap = (name: string, clientX: number) => user.pointer({ keys: '[TouchA]', target: screen.getByRole('button', { name }), coords: { clientX, clientY: 800 } });
    await tap('Delete…', 300);
    await tap('Delete', 304);
    expect(onConfirm).not.toHaveBeenCalled();
    await tap('Delete', 250);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await tap(t('ui.cancel'), 100);

    await tap('Delete…', 300);
    await tap('Delete', 304);
    screen.getByRole('button', { name: 'Delete' }).focus();
    await user.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('two taps with something typed between them, and two clicks the browser counts apart, are no double tap', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <>
        <Input label="Name" value="" onChange={() => {}} />
        <ConfirmDialog open title="Delete it?" confirmLabel="Delete" onConfirm={onConfirm} onCancel={() => {}} />
      </>,
    );
    const press = (keys: string) => user.pointer({ keys, target: screen.getByRole('button', { name: 'Delete' }), coords: { clientX: 500, clientY: 300 } });
    await press('[TouchA]');
    fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'a' } });
    await press('[TouchA]');
    expect(onConfirm).toHaveBeenCalledTimes(2);

    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Delete' }), { pointerType: 'mouse', clientX: 10, clientY: 10 });
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }), { detail: 1 });
    }
    expect(onConfirm).toHaveBeenCalledTimes(4);
  });

  it('gives focus back where it was opened from', async () => {
    const user = userEvent.setup();
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>Open</Button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Add a node">
            Nothing here
          </Dialog>
        </>
      );
    }
    render(<Page />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.keyboard('{Escape}');
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus());
  });

  it('a tap beside a list in it closes the list, and the dialog stays', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Dialog open onClose={onClose} title="Add a node">
        <Scheme />
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Add a node' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Scheme' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await tapBeside(user);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
