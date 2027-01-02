// The route's conditions (`vars`): rows for a flat list, JSON for anything else, and what the rows
// show but have not emitted held from Save.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import { onPhone, tapTwice } from '../../test/phone';
import { LockProvider, PendingProvider, TooltipProvider, type PendingEntry } from '../../ui';
import { followTaps } from '../../ui/doubleTap';
import { VarsBuilder } from './VarsBuilder';

function renderVars(initial: unknown, { locked = false }: { locked?: boolean } = {}) {
  const changes = vi.fn<(v: unknown) => void>();
  let current = initial;
  let pending: PendingEntry[] = [];
  function Harness({ locked: isLocked }: { locked: boolean }) {
    const [value, setValue] = useState(initial);
    return (
      <TooltipProvider>
        <PendingProvider onChange={(entries) => (pending = entries)}>
          <LockProvider locked={isLocked}>
            <VarsBuilder
              value={value}
              onChange={(v) => {
                current = v;
                changes(v);
                setValue(v);
              }}
            />
          </LockProvider>
        </PendingProvider>
      </TooltipProvider>
    );
  }
  const user = userEvent.setup();
  const result = render(<Harness locked={locked} />);
  return {
    ...result,
    user,
    changes,
    value: () => current,
    held: () => pending.map((e) => e.message),
    relock: (next: boolean) => result.rerender(<Harness locked={next} />),
  };
}

const variable = (n: number) => screen.getByRole('combobox', { name: t('rt.vars.variableN', { n }) });
const valueBox = (n: number) => screen.getByRole('textbox', { name: t('rt.vars.valueN', { n }) });
const valuesBox = (n: number) => screen.getByRole('textbox', { name: t('rt.vars.valuesN', { n }) });
const negate = (n: number) => screen.getByRole('checkbox', { name: t('rt.vars.notN', { n }) });

async function chooseOp(user: ReturnType<typeof userEvent.setup>, n: number, op: string) {
  await user.click(screen.getByRole('combobox', { name: t('rt.vars.operatorN', { n }) }));
  const option = (await screen.findAllByRole('option')).find((o) => o.querySelector('.ui-select__label')?.textContent === op);
  if (!option) throw new Error(`no option ${op}`);
  await user.click(option);
}

async function addRow(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: t('rt.vars.add') }));
}

describe('VarsBuilder rows', () => {
  it('round-trips a flat list: nothing is emitted until a row changes, and a change back gives the same value', async () => {
    const initial = [['arg_id', '==', '1'], ['http_x', '~~', '^a']];
    const h = renderVars(initial);
    expect(variable(1)).toHaveValue('arg_id');
    expect(valueBox(1)).toHaveValue('1');
    expect(variable(2)).toHaveValue('http_x');
    expect(valueBox(2)).toHaveValue('^a');
    expect(h.changes).not.toHaveBeenCalled();

    await h.user.type(valueBox(1), '2');
    expect(h.value()).toEqual([['arg_id', '==', '12'], ['http_x', '~~', '^a']]);
    await h.user.type(valueBox(1), '{Backspace}');
    expect(h.value()).toEqual(initial);
  });

  it('round-trips a negated (four-element) condition, and the not toggle writes or removes "!"', async () => {
    const h = renderVars([['arg_a', '!', '==', 'x']]);
    expect(negate(1)).toBeChecked();
    await h.user.type(valueBox(1), 'y');
    expect(h.value()).toEqual([['arg_a', '!', '==', 'xy']]);
    await h.user.click(negate(1));
    expect(h.value()).toEqual([['arg_a', '==', 'xy']]);
    await h.user.click(negate(1));
    expect(h.value()).toEqual([['arg_a', '!', '==', 'xy']]);
  });

  it('`in` takes tags and emits an array', async () => {
    const h = renderVars(undefined);
    await addRow(h.user);
    await h.user.type(variable(1), 'arg_id');
    await chooseOp(h.user, 1, 'in');
    await h.user.type(valuesBox(1), 'a{Enter}b{Enter}');
    expect(h.value()).toEqual([['arg_id', 'in', ['a', 'b']]]);
  });

  it('a list is back with its operator after another one was chosen by mistake (LISTS-11)', async () => {
    const h = renderVars([['arg_id', 'in', ['a', 'b', 'c']]]);
    await chooseOp(h.user, 1, '==');
    expect(valueBox(1)).toHaveValue('a');
    expect(h.value()).toEqual([['arg_id', '==', 'a']]);
    await chooseOp(h.user, 1, 'in');
    for (const tag of ['a', 'b', 'c']) expect(screen.getByRole('button', { name: t('ui.tags.remove', { tag }) })).toBeInTheDocument();
    expect(h.value()).toEqual([['arg_id', 'in', ['a', 'b', 'c']]]);
  });

  it('a numeric comparison emits a number; text that is not one is held, the last number staying in the value', async () => {
    const h = renderVars(undefined);
    await addRow(h.user);
    await h.user.type(variable(1), 'arg_age');
    await chooseOp(h.user, 1, '>');
    await h.user.type(valueBox(1), '18');
    expect(h.value()).toEqual([['arg_age', '>', 18]]);

    await h.user.clear(valueBox(1));
    await h.user.type(valueBox(1), 'abc');
    expect(h.value()).toEqual([['arg_age', '>', 18]]);
    expect(h.held()).toEqual([t('rt.vars.held.notNumber', { n: 1, text: 'abc' })]);
    expect(valueBox(1)).toHaveAttribute('aria-invalid', 'true');
  });

  it('a number in a list falls back to JSON; adding "!" there keeps the numbers', async () => {
    const h = renderVars([['post_arg.id', 'in', [1, 2]]]);
    const box = await screen.findByRole('textbox', { name: t('rt.vars.json') });
    expect(screen.queryByRole('combobox', { name: t('rt.vars.variableN', { n: 1 }) })).not.toBeInTheDocument();
    await h.user.click(box);
    await h.user.keyboard('{Control>}a{/Control}');
    await h.user.paste('[["post_arg.id", "!", "in", [1, 2]]]');
    expect(h.value()).toEqual([['post_arg.id', '!', 'in', [1, 2]]]);
  });

  it('ticking "not" on a `has` with a number keeps the number', async () => {
    const h = renderVars([['post_arg.tags', 'has', 7]]);
    await h.user.click(negate(1));
    expect(h.value()).toEqual([['post_arg.tags', '!', 'has', 7]]);
  });

  it('a held middle row keeps its stored condition, in order; fixed, it replaces it', async () => {
    const h = renderVars([['a', '==', '1'], ['b', '>', 2], ['c', '==', '3']]);
    await h.user.clear(valueBox(2));
    await h.user.type(valueBox(2), 'abc');
    expect(h.held()).toEqual([t('rt.vars.held.notNumber', { n: 2, text: 'abc' })]);
    expect(h.value()).toEqual([['a', '==', '1'], ['b', '>', 2], ['c', '==', '3']]);
    await h.user.clear(variable(2));
    expect(h.value()).toEqual([['a', '==', '1'], ['b', '>', 2], ['c', '==', '3']]);
    await h.user.type(variable(2), 'b');
    await h.user.clear(valueBox(2));
    await h.user.type(valueBox(2), '5');
    expect(h.held()).toEqual([]);
    expect(h.value()).toEqual([['a', '==', '1'], ['b', '>', 5], ['c', '==', '3']]);
  });

  it('a number compared with == stays a number while the text is one', async () => {
    const h = renderVars([['arg_id', '==', 1]]);
    await h.user.type(valueBox(1), '0');
    expect(h.value()).toEqual([['arg_id', '==', 10]]);
  });

  it('a value without a variable is held; a blank row holds nothing and emits nothing', async () => {
    const h = renderVars([['arg_a', '==', 'x']]);
    await addRow(h.user);
    expect(h.held()).toEqual([]);
    expect(h.changes).not.toHaveBeenCalled();
    await h.user.type(valueBox(2), 'v');
    expect(h.held()).toEqual([t('rt.vars.held.noVariable', { n: 2 })]);
    expect(h.value()).toEqual([['arg_a', '==', 'x']]);
    await h.user.type(variable(2), 'arg_b');
    expect(h.held()).toEqual([]);
    expect(h.value()).toEqual([['arg_a', '==', 'x'], ['arg_b', '==', 'v']]);
  });

  it('spaces typed around a variable are never sent, and go from the box when it is left; a stored one is left alone', async () => {
    const h = renderVars([['arg_a ', '==', 'x']]);
    await h.user.click(variable(1));
    await h.user.tab();
    expect(h.changes).not.toHaveBeenCalled();

    await addRow(h.user);
    await h.user.type(valueBox(2), 'y');
    await h.user.type(variable(2), ' arg_b ');
    expect(h.value()).toEqual([['arg_a ', '==', 'x'], ['arg_b', '==', 'y']]);
    expect(variable(2)).toHaveValue(' arg_b ');
    await h.user.tab();
    expect(variable(2)).toHaveValue('arg_b');
    expect(h.value()).toEqual([['arg_a ', '==', 'x'], ['arg_b', '==', 'y']]);
  });

  it('removing the last row removes vars', async () => {
    const h = renderVars([['arg_a', '==', 'x']]);
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.removeN', { n: 1 }) }));
    expect(h.value()).toBeUndefined();
    expect(h.changes).toHaveBeenLastCalledWith(undefined);
  });

  it('reorders rows', async () => {
    const h = renderVars([['a', '==', '1'], ['b', '==', '2']]);
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.downN', { n: 1 }) }));
    expect(h.value()).toEqual([['b', '==', '2'], ['a', '==', '1']]);
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.upN', { n: 2 }) }));
    expect(h.value()).toEqual([['a', '==', '1'], ['b', '==', '2']]);
  });

  it('rows keep their own input when a row above them is removed', async () => {
    const h = renderVars([['a', '==', '1'], ['b', '>', 2], ['c', 'ipmatch', ['10.0.0.1']]]);
    // Row 2 holds text that is not a number; row 3 holds address text its tag box refused.
    await h.user.clear(valueBox(2));
    await h.user.type(valueBox(2), 'abc');
    await h.user.type(valuesBox(3), 'nope{Enter}');
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.removeN', { n: 1 }) }));

    expect(variable(1)).toHaveValue('b');
    expect(valueBox(1)).toHaveValue('abc');
    expect(variable(2)).toHaveValue('c');
    expect(valuesBox(2)).toHaveValue('nope');
    expect(h.held()).toEqual(
      expect.arrayContaining([
        t('rt.vars.held.notNumber', { n: 1, text: 'abc' }),
        t('ui.pending.tag', { field: t('rt.vars.valuesN', { n: 2 }), text: 'nope', reason: t('rt.issue.addr', { addr: 'nope' }) }),
      ]),
    );
    // The held row keeps its last good condition in the value, in its place.
    expect(h.value()).toEqual([['b', '>', 2], ['c', 'ipmatch', ['10.0.0.1']]]);
    await h.user.clear(valueBox(1));
    await h.user.type(valueBox(1), '3');
    expect(h.value()).toEqual([['b', '>', 3], ['c', 'ipmatch', ['10.0.0.1']]]);
  });

  it('ipmatch refuses text that is not an address, and holds a row with none', async () => {
    const h = renderVars(undefined);
    await addRow(h.user);
    await h.user.type(variable(1), 'remote_addr');
    await chooseOp(h.user, 1, 'ipmatch');
    expect(h.held()).toEqual([t('rt.vars.held.noAddress', { n: 1 })]);
    await h.user.type(valuesBox(1), 'nope{Enter}');
    expect(h.held()).toContain(t('ui.pending.tag', { field: t('rt.vars.valuesN', { n: 1 }), text: 'nope', reason: t('rt.issue.addr', { addr: 'nope' }) }));
    await h.user.clear(valuesBox(1));
    await h.user.type(valuesBox(1), '10.0.0.0/8{Enter}');
    expect(h.held()).toEqual([]);
    expect(h.value()).toEqual([['remote_addr', 'ipmatch', ['10.0.0.0/8']]]);
  });
});

describe('VarsBuilder JSON', () => {
  const NESTED = [['OR', ['arg_a', '==', '1'], ['arg_b', '==', '2']]];

  it('shows nested groups as JSON, with a note, and emits nothing unless it is edited', async () => {
    const h = renderVars(NESTED);
    expect(await screen.findByRole('textbox', { name: t('rt.vars.json') })).toBeInTheDocument();
    expect(screen.getByText(t('rt.vars.jsonNote'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('rt.vars.asRows') })).not.toBeInTheDocument();
    expect(h.changes).not.toHaveBeenCalled();
    expect(h.value()).toBe(NESTED);
  });

  it('switches to JSON from rows and back while the JSON can be rows', async () => {
    const h = renderVars([['arg_a', '==', 'x']]);
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.asJson') }));
    const editor = await screen.findByRole('textbox', { name: t('rt.vars.json') });
    expect(editor.textContent?.replace(/\s/g, '')).toBe('[["arg_a","==","x"]]');
    expect(h.changes).not.toHaveBeenCalled();

    await h.user.click(screen.getByRole('button', { name: t('rt.vars.asRows') }));
    expect(variable(1)).toHaveValue('arg_a');
  });

  it('holds JSON that does not parse or is not a list; a list is emitted, an empty one removes vars', async () => {
    const h = renderVars(NESTED);
    const editor = await screen.findByRole('textbox', { name: t('rt.vars.json') });
    await h.user.click(editor);
    await h.user.keyboard('{Control>}a{/Control}');
    await h.user.paste('[["a", "==",');
    expect(h.held()).toEqual([t('rt.vars.held.json')]);
    expect(h.value()).toBe(NESTED);
    expect(editor).toHaveAccessibleDescription(t('rt.vars.held.json'));

    await h.user.keyboard('{Control>}a{/Control}');
    await h.user.paste('{"a": 1}');
    expect(h.held()).toEqual([t('rt.vars.held.jsonList')]);

    await h.user.keyboard('{Control>}a{/Control}');
    await h.user.paste('[["a", "==", "1"]]');
    expect(h.held()).toEqual([]);
    expect(editor).not.toHaveAccessibleDescription();
    expect(h.value()).toEqual([['a', '==', '1']]);
    // Now representable, so the rows are offered.
    expect(screen.getByRole('button', { name: t('rt.vars.asRows') })).toBeInTheDocument();

    await h.user.keyboard('{Control>}a{/Control}');
    await h.user.paste('[]');
    expect(h.value()).toBeUndefined();
  });

  // Final wave E3: APISIX takes `vars: {}` as an empty list (an empty Lua table, schema_def.lua `vars = {type = "array"}`).
  it('a stored empty object is an empty condition list: rows, nothing held, kept as stored until the conditions are edited', async () => {
    const stored = {};
    const h = renderVars(stored);
    expect(screen.getByRole('button', { name: t('rt.vars.add') })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: t('rt.vars.json') })).not.toBeInTheDocument();
    expect(h.held()).toEqual([]);
    // As JSON, it is no held input either, and back to rows is offered.
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.asJson') }));
    expect(await screen.findByRole('textbox', { name: t('rt.vars.json') })).toBeInTheDocument();
    expect(h.held()).toEqual([]);
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.asRows') }));
    expect(h.changes).not.toHaveBeenCalled();
    expect(h.value()).toBe(stored);

    await addRow(h.user);
    await h.user.type(variable(1), 'arg_a');
    await h.user.type(valueBox(1), 'x');
    expect(h.value()).toEqual([['arg_a', '==', 'x']]);
  });

  it('typed as JSON, an empty object is an empty list too: nothing held, vars removed', async () => {
    const h = renderVars([['a', '==', '1']]);
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.asJson') }));
    const editor = await screen.findByRole('textbox', { name: t('rt.vars.json') });
    await h.user.click(editor);
    await h.user.keyboard('{Control>}a{/Control}');
    await h.user.paste('{}');
    expect(h.held()).toEqual([]);
    expect(h.value()).toBeUndefined();
  });

  it('holds JSON that JSON.parse would change without a word: a number rounded, a key written twice', async () => {
    const h = renderVars([['a', '==', '1']]);
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.asJson') }));
    const editor = await screen.findByRole('textbox', { name: t('rt.vars.json') });
    const replace = async (text: string) => {
      await h.user.click(editor);
      await h.user.keyboard('{Control>}a{/Control}');
      await h.user.paste(text);
    };
    await replace('[["arg_id", "==", 9007199254740993]]');
    expect(h.held()).toEqual([t('ui.pending.inexact', { field: t('rt.vars.label'), text: '9007199254740993' })]);
    await replace('[["arg_id", "==", {"a": 1, "a": 2}]]');
    expect(h.held()).toEqual([t('ui.pending.duplicateKey', { field: t('rt.vars.label'), key: 'a' })]);
    expect(h.value()).toEqual([['a', '==', '1']]);
  });

  it('refuses to switch to JSON while a row holds input', async () => {
    const h = renderVars([['a', '>', 1]]);
    await h.user.clear(valueBox(1));
    await h.user.type(valueBox(1), 'x');
    await h.user.click(screen.getByRole('button', { name: t('rt.vars.asJson') }));
    expect(screen.queryByRole('textbox', { name: t('rt.vars.json') })).not.toBeInTheDocument();
    expect(valueBox(1)).toHaveValue('x');
  });
});

describe('VarsBuilder by keyboard: focus stays in the conditions', () => {
  const button = (name: string) => screen.getByRole('button', { name });
  async function press(user: ReturnType<typeof userEvent.setup>, name: string) {
    button(name).focus();
    await user.keyboard('{Enter}');
  }

  it('removing a condition moves it to the next Remove, and to Add condition after the last', async () => {
    const h = renderVars([['a', '==', '1'], ['b', '==', '2'], ['c', '==', '3']]);
    await press(h.user, t('rt.vars.removeN', { n: 1 }));
    expect(h.value()).toEqual([['b', '==', '2'], ['c', '==', '3']]);
    expect(button(t('rt.vars.removeN', { n: 1 }))).toHaveFocus();
    await press(h.user, t('rt.vars.removeN', { n: 2 }));
    expect(h.value()).toEqual([['b', '==', '2']]);
    expect(button(t('rt.vars.add'))).toHaveFocus();
  });

  // A button that turns `disabled` under the user loses focus to the page (ui/Button.tsx).
  it('a condition moved to the top or the bottom leaves it on the button, which then does nothing', async () => {
    const h = renderVars([['a', '==', '1'], ['b', '==', '2']]);
    await press(h.user, t('rt.vars.upN', { n: 2 }));
    const up = button(t('rt.vars.upN', { n: 1 }));
    expect(up).toHaveFocus();
    expect(up).toBeEnabled();
    expect(up).toHaveAttribute('aria-disabled', 'true');
    await h.user.keyboard('{Enter}');
    expect(h.value()).toEqual([['b', '==', '2'], ['a', '==', '1']]);
    expect(h.changes).toHaveBeenCalledTimes(1);

    await press(h.user, t('rt.vars.downN', { n: 1 }));
    expect(h.value()).toEqual([['a', '==', '1'], ['b', '==', '2']]);
    expect(button(t('rt.vars.downN', { n: 2 }))).toHaveFocus();
    expect(button(t('rt.vars.downN', { n: 2 }))).toBeEnabled();
  });

  it('a switch to JSON moves it to the editor; back, to the first condition, or to Add condition without one', async () => {
    const h = renderVars([['a', '==', '1']]);
    await press(h.user, t('rt.vars.asJson'));
    await waitFor(() => expect(screen.getByRole('textbox', { name: t('rt.vars.json') })).toHaveFocus());
    await press(h.user, t('rt.vars.asRows'));
    expect(variable(1)).toHaveFocus();

    h.unmount();
    const none = renderVars(undefined);
    await press(none.user, t('rt.vars.asJson'));
    await waitFor(() => expect(screen.getByRole('textbox', { name: t('rt.vars.json') })).toHaveFocus());
    await press(none.user, t('rt.vars.asRows'));
    expect(button(t('rt.vars.add'))).toHaveFocus();
  });
});

describe('VarsBuilder locked', () => {
  it('reads as a list of conditions, values as JSON, and says all must match', () => {
    renderVars([['arg_id', '==', '1'], ['remote_addr', '!', 'ipmatch', ['10.0.0.0/8']]], { locked: true });
    const list = screen.getByRole('list', { name: t('rt.vars.label') });
    const items = within(list).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      `arg_id=="1"(${t('rt.vars.op.==')})`,
      `remote_addr${t('rt.vars.not')} ipmatch["10.0.0.0/8"](${t('rt.vars.op.ipmatch')})`,
    ]);
    expect(screen.getByText(t('rt.vars.allMatch'))).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('no conditions read as such', () => {
    renderVars(undefined, { locked: true });
    expect(screen.getByText(t('rt.vars.none'))).toBeInTheDocument();
  });

  it('a stored empty object reads as no conditions', () => {
    renderVars({}, { locked: true });
    expect(screen.getByText(t('rt.vars.none'))).toBeInTheDocument();
  });

  it('nested groups read as JSON, not editable', async () => {
    renderVars([['OR', ['a', '==', '1'], ['b', '==', '2']]], { locked: true });
    expect(await screen.findByRole('textbox', { name: t('rt.vars.json') })).toHaveAttribute('aria-readonly', 'true');
  });

  it('a row being typed is gone once the editor locks', async () => {
    const h = renderVars([['a', '==', '1']]);
    await addRow(h.user);
    await h.user.type(valueBox(2), 'v');
    h.relock(true);
    h.relock(false);
    expect(screen.queryByRole('textbox', { name: t('rt.vars.valueN', { n: 2 }) })).not.toBeInTheDocument();
    expect(h.held()).toEqual([]);
  });
});

describe('on a phone, where a condition is a block', () => {
  beforeAll(followTaps);
  beforeEach(() => {
    document.documentElement.dataset.layout = 'phone';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.layout;
  });

  it('every field has a label one sees, the operator’s with what it means; a tap on one goes to its field', async () => {
    const { user, container } = renderVars([['arg_a', '~~', 'x'], ['arg_b', 'in', ['1', '2']]]);
    const labels = [...container.querySelectorAll<HTMLElement>('[data-row]')].map((row) => [...row.querySelectorAll<HTMLElement>('[data-label]')].map((cell) => cell.dataset.label));
    const operator = (op: string) => t('rt.vars.operatorMeans', { meaning: t(`rt.vars.op.${op}`) });
    expect(labels).toEqual([
      [t('rt.vars.variableN', { n: 1 }), operator('~~'), t('rt.vars.value')],
      [t('rt.vars.variableN', { n: 2 }), operator('in'), t('rt.vars.value')],
    ]);
    await user.click(valueBox(1).parentElement!);
    expect(valueBox(1)).toHaveFocus();
    await user.click(valuesBox(2).closest('[data-label]')!);
    expect(valuesBox(2)).toHaveFocus();
  });

  it('after Remove the focus is on the Remove that came in its place, and after the last one on Add', async () => {
    const { user } = renderVars([['arg_a', '==', 'x'], ['arg_b', '==', 'y']]);
    const button = (name: string) => screen.getByRole('button', { name });
    await user.click(button(t('rt.vars.removeN', { n: 1 })));
    expect(variable(1)).toHaveValue('arg_b');
    expect(button(t('rt.vars.removeN', { n: 1 }))).toHaveFocus();
    await user.click(button(t('rt.vars.removeN', { n: 1 })));
    expect(button(t('rt.vars.add'))).toHaveFocus();
  });

  it('a double tap on Remove takes one condition, though the next one comes up under the finger', async () => {
    const { user, value } = renderVars([['arg_a', '==', 'x'], ['arg_b', '==', 'y'], ['arg_c', '==', 'z']]);
    await tapTwice(user, () => screen.getByRole('button', { name: t('rt.vars.removeN', { n: 1 }) }));
    expect(value()).toEqual([['arg_b', '==', 'y'], ['arg_c', '==', 'z']]);
  });

  it('turning the phone moves only the tools, which come first on a phone; the field in use keeps its text and focus', async () => {
    const turn = onPhone();
    const { user, container } = renderVars([['arg_a', '==', 'x']]);
    const box = variable(1);
    await user.type(box, 'bc');
    const toolsFirst = () => container.querySelector('[data-row]')!.firstElementChild!.contains(screen.getByRole('button', { name: t('rt.vars.removeN', { n: 1 }) }));
    expect(toolsFirst()).toBe(true);
    turn(false);
    expect(toolsFirst()).toBe(false);
    expect(variable(1)).toBe(box);
    expect(box).toHaveValue('arg_abc');
    expect(box).toHaveFocus();
  });
});
