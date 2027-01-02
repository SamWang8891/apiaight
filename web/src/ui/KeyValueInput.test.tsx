import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { KeyValueInput, PendingProvider, type KeyValueInputProps } from './index';

type Map = Record<string, string>;

type Extra = Pick<KeyValueInputProps, 'refuseKey'>;

function Harness({ initial, onChange, ...extra }: { initial: Map; onChange: (v: Map) => void } & Extra) {
  const [value, setValue] = useState(initial);
  return (
    <KeyValueInput
      {...extra}
      label="Labels"
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

function setup(initial: Map, extra: Extra = {}) {
  const onChange = vi.fn<(v: Map) => void>();
  const user = userEvent.setup();
  let held: string[] = [];
  render(
    <PendingProvider onChange={(entries) => (held = entries.map((entry) => entry.message))}>
      <Harness initial={initial} onChange={onChange} {...extra} />
    </PendingProvider>,
  );
  return { onChange, user, held: () => held };
}

const keyInput = (n: number) => screen.getByRole('textbox', { name: t('ui.kv.keyN', { n }) });
const valueInput = (n: number) => screen.getByRole('textbox', { name: t('ui.kv.valueN', { n }) });

describe('KeyValueInput', () => {
  // Task 16b item 19: the field's help and error describe its inputs.
  it("its help, then its error, is every input's accessible description", () => {
    const { rerender } = render(<KeyValueInput label="Labels" help="Shown in the list" value={{ env: 'prod' }} onChange={() => {}} />);
    expect(keyInput(1)).toHaveAccessibleDescription('Shown in the list');
    expect(valueInput(1)).toHaveAccessibleDescription('Shown in the list');
    rerender(<KeyValueInput label="Labels" help="Shown in the list" error="Too many labels" value={{ env: 'prod' }} onChange={() => {}} />);
    expect(keyInput(1)).toHaveAccessibleDescription('Too many labels');
    expect(valueInput(1)).toHaveAccessibleDescription('Too many labels');
  });

  it("a row's own problem is the inputs' accessible description too", async () => {
    const { user } = setup({ env: 'prod' });
    await user.click(screen.getByRole('button', { name: t('ui.kv.add') }));
    await user.type(valueInput(2), 'orphan');
    expect(keyInput(2)).toHaveAccessibleDescription(t('ui.kv.noKey'));
  });

  it('shows one row per entry', () => {
    setup({ env: 'prod', team: 'core' });
    expect(keyInput(1)).toHaveValue('env');
    expect(valueInput(1)).toHaveValue('prod');
    expect(keyInput(2)).toHaveValue('team');
    expect(valueInput(2)).toHaveValue('core');
  });

  it('edits a value', async () => {
    const { onChange, user } = setup({ env: 'prod' });
    await user.clear(valueInput(1));
    await user.type(valueInput(1), 'dev');
    expect(onChange).toHaveBeenLastCalledWith({ env: 'dev' });
  });

  it('renames a key, keeping its value and position', async () => {
    const { onChange, user } = setup({ env: 'prod', team: 'core' });
    await user.clear(keyInput(1));
    await user.type(keyInput(1), 'stage');
    expect(onChange).toHaveBeenLastCalledWith({ stage: 'prod', team: 'core' });
    expect(Object.keys(onChange.mock.lastCall?.[0] ?? {})).toEqual(['stage', 'team']);
  });

  it('adds an entry', async () => {
    const { onChange, user } = setup({ env: 'prod' });
    await user.click(screen.getByRole('button', { name: t('ui.kv.add') }));
    expect(keyInput(2)).toHaveFocus();
    await user.keyboard('team');
    expect(onChange).toHaveBeenLastCalledWith({ env: 'prod', team: '' });
    await user.type(valueInput(2), 'core');
    expect(onChange).toHaveBeenLastCalledWith({ env: 'prod', team: 'core' });
  });

  it('removes an entry', async () => {
    const { onChange, user } = setup({ env: 'prod', team: 'core' });
    await user.click(screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) }));
    expect(onChange).toHaveBeenLastCalledWith({ team: 'core' });
    expect(keyInput(1)).toHaveValue('team');
  });

  // UI-11: with no row after it, focus fell to the page, and Tab started over at the top.
  it('removing a row leaves focus on the Remove button that takes its place, or on the last one', async () => {
    const { user } = setup({ env: 'prod', team: 'core', tier: 'gold' });
    const remove = (n: number) => screen.getByRole('button', { name: t('ui.kv.remove', { n }) });
    await user.click(remove(1));
    expect(remove(1)).toHaveFocus();
    await user.click(remove(2));
    expect(keyInput(1)).toHaveValue('team');
    expect(remove(1)).toHaveFocus();
  });

  it('starts an empty map with one blank row, and never drops to zero rows', async () => {
    const { onChange, user } = setup({});
    expect(keyInput(1)).toHaveValue('');
    await user.type(keyInput(1), 'env');
    expect(onChange).toHaveBeenLastCalledWith({ env: '' });
    await user.click(screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) }));
    expect(onChange).toHaveBeenLastCalledWith({});
    expect(keyInput(1)).toHaveValue('');
    expect(keyInput(1)).toHaveFocus();
  });

  it('keeps a stored entry with an empty key through an edit of another row', async () => {
    const { onChange, user } = setup({ '': 'x', a: 'y' });
    await user.type(valueInput(2), '!');
    expect(onChange).toHaveBeenLastCalledWith({ '': 'x', a: 'y!' });
  });

  it('renaming a key to one already stored keeps the stored entry and flags the renamed row', async () => {
    const { onChange, user } = setup({ env: 'prod', team: 'core' });
    await user.clear(keyInput(1));
    await user.type(keyInput(1), 'team');
    // Held: the row's last good entry (env) stays in the map, in its place.
    expect(onChange).toHaveBeenLastCalledWith({ env: 'prod', team: 'core' });
    expect(keyInput(1)).toHaveAttribute('aria-invalid', 'true');
    expect(keyInput(2)).not.toHaveAttribute('aria-invalid');
    await user.type(keyInput(1), 's');
    expect(onChange).toHaveBeenLastCalledWith({ teams: 'prod', team: 'core' });
  });

  it('keeps the first of two equal keys and flags the second', async () => {
    const { onChange, user } = setup({ env: 'prod' });
    await user.click(screen.getByRole('button', { name: t('ui.kv.add') }));
    await user.keyboard('env');
    await user.type(valueInput(2), 'dev');
    expect(onChange).toHaveBeenLastCalledWith({ env: 'prod' });
    expect(screen.getByText(t('ui.kv.duplicate'))).toBeInTheDocument();
  });

  describe('a key the map does not take (refuseKey)', () => {
    const WHY = 'own has a field of its own';
    const refuseKey = (key: string) => (key === 'own' ? WHY : undefined);

    it('its row stays as typed, flagged with the reason, and holds Save; typed on to another key, it is sent', async () => {
      const { onChange, user, held } = setup({ env: 'prod' }, { refuseKey });
      await user.click(screen.getByRole('button', { name: t('ui.kv.add') }));
      await user.keyboard('own');
      await user.type(valueInput(2), 'x');
      expect([keyInput(2), valueInput(2)].map((box) => (box as HTMLInputElement).value)).toEqual(['own', 'x']);
      expect(keyInput(2)).toHaveAttribute('aria-invalid', 'true');
      expect(keyInput(1)).not.toHaveAttribute('aria-invalid');
      expect(keyInput(2)).toHaveAccessibleDescription(WHY);
      expect(held()).toEqual([t('ui.pending.problem', { field: 'Labels', problem: WHY })]);
      await user.type(keyInput(2), 'er');
      expect(onChange).toHaveBeenLastCalledWith({ env: 'prod', owner: 'x' });
      expect(held()).toEqual([]);
      for (const [map] of onChange.mock.calls) expect(map).not.toHaveProperty('own');
    });

    it('a stored entry renamed to it stays stored as it was; one stored under it can still be edited', async () => {
      const { onChange, user } = setup({ env: 'prod', own: 'stored' }, { refuseKey });
      await user.type(valueInput(2), '!');
      expect(onChange).toHaveBeenLastCalledWith({ env: 'prod', own: 'stored!' });
      await user.click(screen.getByRole('button', { name: t('ui.kv.remove', { n: 2 }) }));
      await user.clear(keyInput(1));
      await user.type(keyInput(1), 'own');
      expect(onChange).toHaveBeenLastCalledWith({ env: 'prod' });
      expect(keyInput(1)).toHaveValue('own');
    });

    it('a change from outside that ends the reason keeps the row, held until it is edited, and never drops it', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn<(v: Map) => void>();
      const field = (value: Map, refused: string[]) => (
        <KeyValueInput label="Labels" value={value} onChange={onChange} refuseKey={(key) => (refused.includes(key) ? WHY : undefined)} />
      );
      const { rerender } = render(field({}, ['own']));
      await user.type(valueInput(1), 'x');
      await user.type(keyInput(1), 'own');
      rerender(field({}, []));
      expect([keyInput(1), valueInput(1)].map((box) => (box as HTMLInputElement).value)).toEqual(['own', 'x']);
      expect(keyInput(1)).toHaveAccessibleDescription(t('ui.kv.kept'));
      await user.type(valueInput(1), 'y');
      expect(onChange).toHaveBeenLastCalledWith({ own: 'xy' });
    });
  });

  // An object's own `__proto__` is set by defining it, never by assigning it.
  it('a key __proto__ is an entry like any other: typed, and stored while another row is edited', async () => {
    const stored = JSON.parse('{"__proto__": "stored", "env": "prod"}') as Map;
    const { onChange, user } = setup(stored);
    const sent = () => JSON.stringify(onChange.mock.lastCall?.[0]);
    await user.type(valueInput(2), '!');
    expect(sent()).toBe('{"__proto__":"stored","env":"prod!"}');
    await user.click(screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) }));
    expect(sent()).toBe('{"env":"prod!"}');
    await user.click(screen.getByRole('button', { name: t('ui.kv.add') }));
    await user.keyboard('__proto__');
    await user.type(valueInput(2), 'x');
    expect(sent()).toBe('{"env":"prod!","__proto__":"x"}');
  });
});
