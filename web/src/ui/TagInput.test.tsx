import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { TagInput, type TagInputProps } from './index';

function Harness({ initial = [], onChange, ...props }: Partial<Omit<TagInputProps, 'value'>> & { initial?: string[]; onChange: (v: string[]) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <TagInput
      label="Hosts"
      {...props}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

function setup(props: Omit<Parameters<typeof Harness>[0], 'onChange'> = {}) {
  const onChange = vi.fn<(v: string[]) => void>();
  const user = userEvent.setup();
  render(<Harness {...props} onChange={onChange} />);
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hosts' });
  return { onChange, user, input };
}

describe('TagInput', () => {
  it('adds the typed tag on Enter', async () => {
    const { onChange, user, input } = setup();
    await user.type(input, 'a.example.com{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['a.example.com']);
    expect(input).toHaveValue('');
    expect(screen.getByText('a.example.com')).toBeInTheDocument();
  });

  it('adds the typed tag on comma, without the comma', async () => {
    const { onChange, user, input } = setup({ initial: ['a'] });
    await user.type(input, 'b,');
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b']);
    expect(input).toHaveValue('');
  });

  // UI-20: Android's keyboards send key "Unidentified", code 229, for every character. Simulated: no phone was at hand.
  it('a typed comma separates on a keyboard that names no keys too', () => {
    const { onChange, input } = setup();
    input.focus();
    let text = '';
    for (const c of 'alice,bob') {
      fireEvent.keyDown(input, { key: 'Unidentified', keyCode: 229 });
      fireEvent.change(input, { target: { value: (text = input.value + c) } });
    }
    expect(text).toBe('bob');
    expect(onChange).toHaveBeenLastCalledWith(['alice']);
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(['alice', 'bob']);
  });

  it('text that comes in at once with commas in it (dictated, dropped): a tag before each, the rest stays to be typed on', () => {
    const validate = (tag: string) => (tag.includes('!') ? 'No !' : undefined);
    const { onChange, input } = setup({ validate });
    fireEvent.change(input, { target: { value: 'big cat, dog, ow' } });
    expect(onChange).toHaveBeenLastCalledWith(['big cat', 'dog']);
    expect(input).toHaveValue('ow');
    fireEvent.change(input, { target: { value: 'owl, BAD!, ant' } });
    expect(onChange).toHaveBeenLastCalledWith(['big cat', 'dog', 'owl']);
    expect(input).toHaveValue('BAD! ant');
    expect(screen.getByText('No !')).toBeInTheDocument();
  });

  it('a refused tag stays in the box when a comma is typed after it, without the comma', async () => {
    const { onChange, user, input } = setup({ validate: () => 'Not a host name' });
    await user.type(input, 'x y,');
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('x y');
    expect(screen.getByText('Not a host name')).toBeInTheDocument();
  });

  it('a comma an input method composes waits for the end of the composition', () => {
    const { onChange, input } = setup();
    fireEvent.compositionStart(input);
    fireEvent(input, createEvent('input', input, { target: { value: 'alice,' }, isComposing: true }, { EventType: 'InputEvent' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('alice,');
    fireEvent.compositionEnd(input);
    expect(onChange).toHaveBeenLastCalledWith(['alice']);
    expect(input).toHaveValue('');
  });

  // UI-18: the browser's Settings.
  it.each([{ ctrlKey: true }, { metaKey: true }])('%o and a comma is a shortcut of the browser: nothing is added', (mod) => {
    const { onChange, input } = setup();
    fireEvent.change(input, { target: { value: 'half' } });
    expect(fireEvent.keyDown(input, { key: ',', ...mod })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('half');
  });

  it('adds the typed tag on Tab', async () => {
    const { onChange, user, input } = setup();
    await user.type(input, 'a');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith(['a']);
  });

  it('splits pasted text on whitespace and commas', async () => {
    const { onChange, user, input } = setup();
    await user.click(input);
    await user.paste('a, b c');
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b', 'c']);
    expect(input).toHaveValue('');
  });

  it('ignores duplicates', async () => {
    const { onChange, user, input } = setup({ initial: ['a'] });
    await user.type(input, 'a{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('');
    await user.click(input);
    await user.paste('a b b');
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b']);
  });

  it('with allowRepeats, adds a tag that is already there, where its place counts', async () => {
    const { onChange, user, input } = setup({ initial: ['^/v1/(.*)', '/$1'], allowRepeats: true });
    await user.type(input, '^/v2/(.*){Enter}/$1{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['^/v1/(.*)', '/$1', '^/v2/(.*)', '/$1']);
    expect(input).toHaveValue('');
    await user.click(screen.getAllByRole('button', { name: t('ui.tags.remove', { tag: '/$1' }) })[0] as HTMLElement);
    expect(onChange).toHaveBeenLastCalledWith(['^/v1/(.*)', '^/v2/(.*)', '/$1']);
  });

  it('removes the last tag on Backspace in an empty input', async () => {
    const { onChange, user, input } = setup({ initial: ['a', 'b'] });
    await user.click(input);
    await user.keyboard('{Backspace}');
    expect(onChange).toHaveBeenLastCalledWith(['a']);
  });

  // UI-5: the key's repeats went on from the emptied box to the tags, about 30 a second.
  it('Backspace held down to clear the text stops at the empty box; a fresh press then removes a tag', () => {
    const { onChange, input } = setup({ initial: ['a', 'b', 'c'] });
    input.focus();
    fireEvent.change(input, { target: { value: 'x' } });
    fireEvent.keyDown(input, { key: 'Backspace' });
    fireEvent.change(input, { target: { value: '' } });
    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(input, { key: 'Backspace', repeat: true });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyUp(input, { key: 'Backspace' });
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b']);
  });

  // UI-6: with an input method on, Enter accepts its candidate (or commits Latin letters as typed).
  it.each([
    ['while it composes', { key: 'Enter', isComposing: true }],
    ['in Safari, just after it (key code 229)', { key: 'Enter', keyCode: 229 }],
  ])('Enter that belongs to an input method adds no tag: %s', (_when, init) => {
    const { onChange, input } = setup();
    input.focus();
    fireEvent.change(input, { target: { value: 'ㄓㄨㄥ' } });
    fireEvent.keyDown(input, init);
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('ㄓㄨㄥ');
  });

  it('keeps the text and shows the message when validate rejects a tag', async () => {
    const validate = (tag: string) => (/^[a-z.]+$/.test(tag) ? undefined : 'Not a host name');
    const { onChange, user, input } = setup({ validate });
    await user.type(input, 'BAD!{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('BAD!');
    expect(screen.getByText('Not a host name')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  // Final wave O1: what a paste holds after a refused part is not dropped.
  it('a paste with a refused part: those before it are added; it and every part after it stay in the box, held, and are split again once it is corrected', async () => {
    const validate = (tag: string) => (tag.startsWith('/') ? undefined : 'Starts with /');
    const { onChange, user, input } = setup({ validate });
    await user.click(input);
    await user.paste('/first invalid /last');
    expect(onChange).toHaveBeenLastCalledWith(['/first']);
    expect(input).toHaveValue('invalid /last');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Starts with /')).toBeInTheDocument();
    // Leaving the box does not drop them either.
    await user.tab();
    expect(input).toHaveValue('invalid /last');
    expect(onChange).toHaveBeenCalledTimes(1);
    // The refused part corrected, Enter adds it and what came after it.
    await user.click(input);
    input.setSelectionRange(0, 'invalid'.length);
    await user.keyboard('/fixed{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['/first', '/fixed', '/last']);
    expect(input).toHaveValue('');
  });

  it('a later part refused after a correction stays with what follows it; typed text with a space is still one tag', async () => {
    const validate = (tag: string) => (tag.startsWith('/') ? undefined : 'Starts with /');
    const { onChange, user, input } = setup({ validate });
    await user.click(input);
    await user.paste('bad1 /b bad2 /d');
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('bad1 /b bad2 /d');
    input.setSelectionRange(0, 'bad1'.length);
    await user.keyboard('/a{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['/a', '/b']);
    expect(input).toHaveValue('bad2 /d');
    await user.clear(input);
    await user.type(input, '/x y{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['/a', '/b', '/x y']);
  });

  // Fix round 1, F4: text typed over the whole held text is typed text, one tag, as the box's doc says.
  it('text typed over the whole text a paste left is one tag, spaces and all', async () => {
    const validate = (tag: string) => (tag.startsWith('/') ? undefined : 'Starts with /');
    const { onChange, user, input } = setup({ validate });
    await user.click(input);
    await user.paste('bad /x');
    expect(input).toHaveValue('bad /x');
    input.setSelectionRange(0, input.value.length);
    await user.keyboard('/a b{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['/a b']);
    expect(input).toHaveValue('');
  });

  it.each(['insertCompositionText', 'insertReplacementText'])('so is what an input method or a correction puts over the whole of it (%s)', async (inputType) => {
    const validate = (tag: string) => (tag.startsWith('/') ? undefined : 'Starts with /');
    const { onChange, user, input } = setup({ validate });
    await user.click(input);
    await user.paste('bad /x');
    input.setSelectionRange(0, input.value.length);
    fireEvent(input, new InputEvent('beforeinput', { inputType, data: '/中 文', bubbles: true }));
    fireEvent.change(input, { target: { value: '/中 文' } });
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['/中 文']);
    // With a comma in it too: one tag before the comma, its space kept.
    await user.paste('bad /x');
    input.setSelectionRange(0, input.value.length);
    fireEvent(input, new InputEvent('beforeinput', { inputType, data: '/a b, /c', bubbles: true }));
    fireEvent.change(input, { target: { value: '/a b, /c' } });
    expect(onChange).toHaveBeenLastCalledWith(['/中 文', '/a b']);
    expect(input).toHaveValue('/c');
  });

  it('a comma typed inside the text a paste left splits all of it, as Enter does', async () => {
    const validate = (tag: string) => (tag.startsWith('/') ? undefined : 'Starts with /');
    const { onChange, user, input } = setup({ validate });
    await user.click(input);
    await user.paste('bad /b /c');
    input.setSelectionRange(0, 'bad'.length);
    await user.keyboard('/a,');
    expect(onChange).toHaveBeenLastCalledWith(['/a', '/b', '/c']);
    expect(input).toHaveValue('');
  });

  // Final wave O2: a paste of several tags replaces the selection, as any paste does.
  it('a paste of several tags replaces the selected text first, then splits', async () => {
    const { onChange, user, input } = setup();
    await user.type(input, '/old');
    input.setSelectionRange(0, input.value.length);
    await user.paste('/new /other');
    expect(onChange).toHaveBeenLastCalledWith(['/new', '/other']);
    expect(input).toHaveValue('');
  });

  it('a paste of several tags goes in at the caret, then splits', async () => {
    const { onChange, user, input } = setup();
    await user.type(input, '/ab');
    input.setSelectionRange(2, 2);
    await user.paste('X /y');
    expect(onChange).toHaveBeenLastCalledWith(['/aX', '/yb']);
  });

  it('removes a tag with its remove button', async () => {
    const { onChange, user } = setup({ initial: ['a', 'b'] });
    await user.click(screen.getByRole('button', { name: t('ui.tags.remove', { tag: 'a' }) }));
    expect(onChange).toHaveBeenLastCalledWith(['b']);
  });

  // SSL-2: a pattern split at its comma is two other patterns, and was saved as such.
  describe('focus after a tag is removed', () => {
    const cross = (tag: string) => screen.getByRole('button', { name: t('ui.tags.remove', { tag }) });

    it('from the keyboard: to the ✕ that takes its place, then the last one, then the text box', async () => {
      const { onChange, user, input } = setup({ initial: ['a', 'b', 'c'] });
      cross('b').focus();
      await user.keyboard('{Enter}');
      expect(onChange).toHaveBeenLastCalledWith(['a', 'c']);
      expect(cross('c')).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(cross('a')).toHaveFocus();
      await user.keyboard(' ');
      expect(onChange).toHaveBeenLastCalledWith([]);
      expect(input).toHaveFocus();
    });

    // On the next tag's ✕, Enter for the text typed on would remove that tag; in the box, a phone's keyboard would open.
    it('by a press: where it was, so one can type on', async () => {
      const { onChange, user, input } = setup({ initial: ['a', 'b', 'c'] });
      await user.type(input, 'd.exa');
      await user.click(cross('b'));
      expect(onChange.mock.calls).toEqual([[['a', 'c']]]);
      expect(input).toHaveFocus();
      await user.keyboard('mple{Enter}');
      expect(onChange).toHaveBeenLastCalledWith(['a', 'c', 'd.example']);

      input.blur();
      for (const tag of ['a', 'c', 'd.example']) await user.click(cross(tag));
      expect(onChange).toHaveBeenLastCalledWith([]);
      expect(document.body).toHaveFocus();
    });

    it.each([['c', 'a'], ['b', 'a'], ['b', 'c'], ['a', 'c']])('by a press on another tag than the one whose ✕ has it: it stays on %s when %s goes', async (focused, pressed) => {
      const { user } = setup({ initial: ['a', 'b', 'c'] });
      cross(focused).focus();
      await user.click(cross(pressed));
      expect(cross(focused)).toHaveFocus();
    });
  });

  describe('of free text (patterns, user agents, sentences)', () => {
    it('a comma and a space typed are part of the tag; Enter, Tab or leaving the box adds it', async () => {
      const { onChange, user, input } = setup({ freeText: true });
      await user.type(input, '^/v[[0-9]{{1,3}/(.*)');
      expect(onChange).not.toHaveBeenCalled();
      expect(input).toHaveValue('^/v[0-9]{1,3}/(.*)');
      await user.keyboard('{Enter}');
      expect(onChange).toHaveBeenLastCalledWith(['^/v[0-9]{1,3}/(.*)']);
      await user.type(input, 'Accept: text/html, text/plain');
      await user.tab();
      expect(onChange).toHaveBeenLastCalledWith(['^/v[0-9]{1,3}/(.*)', 'Accept: text/html, text/plain']);
      expect(input).toHaveValue('');
    });

    it('a pasted line goes into the box as it is, where the caret is', async () => {
      const { onChange, user, input } = setup({ freeText: true });
      await user.type(input, '()');
      input.setSelectionRange(1, 1);
      await user.paste('KHTML, like Gecko');
      expect(input).toHaveValue('(KHTML, like Gecko)');
      expect(onChange).not.toHaveBeenCalled();
      await user.keyboard('{Enter}');
      expect(onChange).toHaveBeenLastCalledWith(['(KHTML, like Gecko)']);
    });

    it('pasted lines are one tag each', async () => {
      const { onChange, user, input } = setup({ freeText: true });
      await user.click(input);
      await user.paste('^/a{1,2}$\r\n  ^/b c$\n\n^/d$\n');
      expect(onChange).toHaveBeenLastCalledWith(['^/a{1,2}$', '^/b c$', '^/d$']);
      expect(input).toHaveValue('');
    });

    it('a refused line and those after it stay in the box, told apart; corrected, each is a tag of its own', async () => {
      const validate = (tag: string) => (tag.startsWith('/') ? undefined : 'Starts with /');
      const { onChange, user, input } = setup({ freeText: true, validate });
      await user.click(input);
      await user.paste('/a, b\nbad, c\n/d, e\n/f');
      expect(onChange).toHaveBeenLastCalledWith(['/a, b']);
      expect(input).toHaveValue('bad, c ↵ /d, e ↵ /f');
      await user.tab();
      expect(input).toHaveValue('bad, c ↵ /d, e ↵ /f');
      await user.click(input);
      input.setSelectionRange(0, 'bad'.length);
      await user.keyboard('/c{Enter}');
      expect(onChange).toHaveBeenLastCalledWith(['/a, b', '/c, c', '/d, e', '/f']);
      expect(input).toHaveValue('');
    });
  });
});
