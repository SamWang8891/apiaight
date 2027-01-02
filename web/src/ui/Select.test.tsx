import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { LockProvider, Select, type Option, type SelectProps } from './index';

const options: Option[] = [
  { value: 'roundrobin', label: 'Round robin' },
  { value: 'chash', label: 'Consistent hash', description: 'Same key, same node' },
  { value: 'ewma', label: 'EWMA' },
  { value: 'least_conn', label: 'Least connections' },
];

function Harness(props: Omit<SelectProps, 'value' | 'onChange' | 'options'> & {
  initial?: string;
  onChange: (v: string | undefined) => void;
}) {
  const { initial, onChange, ...rest } = props;
  const [value, setValue] = useState(initial);
  return (
    <Select
      label="Balancer"
      options={options}
      {...rest}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

function setup(props: Omit<Parameters<typeof Harness>[0], 'onChange'> = {}) {
  const onChange = vi.fn<(v: string | undefined) => void>();
  const user = userEvent.setup();
  render(<Harness {...props} onChange={onChange} />);
  return { onChange, user, trigger: screen.getByRole('combobox', { name: 'Balancer' }) };
}

const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('Select', () => {
  it('shows the selected label, or the placeholder', () => {
    setup({ initial: 'chash' });
    expect(screen.getByRole('combobox', { name: 'Balancer' })).toHaveTextContent('Consistent hash');
  });

  // Task 16b item 16: an empty string that no option has is no selection.
  it("value '' with no such option shows the placeholder, editing and locked", () => {
    setup({ initial: '', placeholder: 'Pick a balancer' });
    const trigger = screen.getByRole('combobox', { name: 'Balancer' });
    expect(trigger).toHaveTextContent('Pick a balancer');
    expect(trigger.querySelector('.ui-select__value--placeholder')).not.toBeNull();
    const { container } = render(
      <LockProvider locked>
        <Select label="Locked" value="" options={options} onChange={() => {}} />
      </LockProvider>,
    );
    expect(container.querySelector('.ro-value--empty')).toHaveTextContent(t('ui.empty'));
  });

  it('picks an option by click', async () => {
    const { onChange, user, trigger } = setup({ placeholder: 'Pick one' });
    expect(trigger).toHaveTextContent('Pick one');
    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: /EWMA/ }));
    expect(onChange).toHaveBeenLastCalledWith('ewma');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).toHaveTextContent('EWMA');
  });

  it('picks an option with the keyboard', async () => {
    const { onChange, user, trigger } = setup({ initial: 'roundrobin' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('chash');
    expect(trigger).toHaveFocus();
  });

  it('with searchable, filters the options as you type', async () => {
    const { onChange, user, trigger } = setup({ searchable: true });
    await user.click(trigger);
    const search = screen.getByRole('textbox', { name: t('ui.select.search') });
    expect(search).toHaveFocus();
    expect(optionNames()).toHaveLength(4);
    await user.type(search, 'conn');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('Least connections');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('least_conn');
  });

  // UI-13: with 60 services the list opened at its top, the chosen one out of sight.
  it('opens with the selected option in view', async () => {
    // jsdom has no layout, and no scrollIntoView: record who asks to be shown.
    const asked: (string | null)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      asked.push(this.textContent);
    };
    try {
      const { user, trigger } = setup({ initial: 'ewma' });
      await user.click(trigger);
      await waitFor(() => expect(asked).toEqual(['EWMA']));
      await user.keyboard('{ArrowDown}');
      expect(asked).toEqual(['EWMA', 'Least connections']);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  // UI-6: Enter accepted a candidate and picked the first match of the unfinished text with it.
  it.each([
    ['while it composes', { isComposing: true }],
    ['in Safari, just after it (key code 229)', { keyCode: 229 }],
  ])('a key that belongs to an input method picks nothing and closes nothing: %s', async (_when, init) => {
    const { onChange, user, trigger } = setup({ searchable: true, initial: 'chash' });
    await user.click(trigger);
    const search = screen.getByRole('textbox', { name: t('ui.select.search') });
    fireEvent.change(search, { target: { value: 'e' } });
    fireEvent.keyDown(search, { key: 'Enter', ...init });
    fireEvent.keyDown(search, { key: 'Escape', ...init });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(search).toHaveValue('e');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it.each<[string, Omit<Parameters<typeof Harness>[0], 'onChange'>, string]>([
    ['a text label', {}, 'Balancer'],
    ['a label with markup, as in the plugin forms', { label: <b>policy</b>, required: true }, `policy (${t('ui.required')})`],
    ['no label of its own', { label: undefined, 'aria-label': 'Operator' }, 'Operator'],
  ])('with %s, the open list and what holds it are named as the field', async (_how, props, name) => {
    const user = userEvent.setup();
    render(<Harness {...props} searchable onChange={() => {}} />);
    await user.click(screen.getByRole('combobox', { name }));
    expect(screen.getByRole('dialog', { name })).toContainElement(screen.getByRole('listbox', { name }));
  });

  it('with searchable, says so when nothing matches', async () => {
    const { user, trigger } = setup({ searchable: true });
    await user.click(trigger);
    await user.type(screen.getByRole('textbox', { name: t('ui.select.search') }), 'zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText(t('ui.select.noMatches'))).toBeInTheDocument();
  });

  // A browser passes a label's click on to the control and gives that the focus: Chromium first, WebKit (not Safari on a
  // Mac) after it. The focus then left the list just opened, which closed it. Chromium's order: e2e/route-editor.spec.ts.
  it.each([true, false])('a click on its label opens it, with the focus as from its button, and a second one closes it (searchable: %s)', async (searchable) => {
    const { trigger } = setup({ searchable });
    const label = screen.getByText<HTMLLabelElement>('Balancer', { selector: 'label' });
    const click = () => {
      fireEvent.pointerDown(label);
      if (fireEvent.click(label)) act(() => label.control?.focus());
    };
    click();
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(searchable ? screen.getByRole('textbox', { name: t('ui.select.search') }) : screen.getByRole('listbox')).toHaveFocus();
    click();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('a click on the label of a disabled one opens nothing', () => {
    const { trigger } = setup({ disabled: true });
    fireEvent.click(screen.getByText('Balancer', { selector: 'label' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(trigger).not.toHaveFocus();
  });

  it('with clearable, emits undefined from the clear button', async () => {
    const { onChange, user } = setup({ initial: 'chash', clearable: true });
    await user.click(screen.getByRole('button', { name: t('ui.select.clear') }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(screen.queryByRole('button', { name: t('ui.select.clear') })).toBeNull();
  });
});
