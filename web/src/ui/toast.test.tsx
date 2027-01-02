import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type MouseEvent } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { Dialog } from './Dialog';
import { Pencil } from 'lucide-react';
import { Button } from './Button';
import { Menu } from './Menu';
import { TooltipProvider } from './Tooltip';
import { Toaster } from './Toaster';
import { dismissToast, getToasts, MAX_VISIBLE, setToastPage, toast, toastsRaised } from './toast';

// Known item 8 and fix round 1 (F3, R5): identical toasts do not stack; at most three show and older
// ones wait collapsed, never dropped; only a visible toast's time runs; none covers a dialog's
// buttons; only a page-bound refusal ends with its page.

// jsdom has no pointer capture; Radix asks for it when a toast is pressed.
beforeAll(() => void Object.assign(Element.prototype, { hasPointerCapture: () => false }));
beforeEach(() => {
  for (const item of getToasts()) dismissToast(item.id);
});
afterEach(() => vi.useRealTimers());

/** The toasts on screen, by message, in the order they show (CSS `order`: raised order, whatever the mount order). */
const shown = () =>
  [...document.querySelectorAll<HTMLElement>('.ui-toast:not(.ui-toast--more)')]
    .sort((a, b) => Number(a.style.order) - Number(b.style.order))
    .map((el) => el.querySelector('.ui-toast__message')?.firstChild?.textContent);
const moreRow = () => document.querySelector<HTMLElement>('.ui-toast--more');

function withDialog(open: boolean) {
  return (
    <>
      <Toaster />
      <Dialog open={open} onClose={() => {}} title="Replace certificate" footer={<button type="button">Use this pair</button>}>
        body
      </Dialog>
    </>
  );
}

describe('toasts', () => {
  it('a toast saying the same as one still showing replaces it and counts the repeat', () => {
    render(<Toaster />);
    const before = toastsRaised();
    act(() => {
      toast.error('Fix 1 problem before saving');
      toast.success('Saved');
      toast.error('Fix 1 problem before saving');
      toast.error('Fix 1 problem before saving');
    });
    expect(toastsRaised()).toBe(before + 4);
    expect(getToasts().map((item) => [item.message, item.count])).toEqual([
      ['Saved', 1],
      ['Fix 1 problem before saving', 3],
    ]);
    expect(shown()).toEqual(['Saved', 'Fix 1 problem before saving']);
    const repeated = [...document.querySelectorAll<HTMLElement>('.ui-toast')].find((el) => el.textContent?.includes('Fix 1 problem')) as HTMLElement;
    expect(within(repeated).getByText(t('ui.toast.repeat', { count: 3 }))).toBeInTheDocument();
    // The same words in another tone are another notice.
    act(() => toast.info('Saved'));
    expect(getToasts().filter((item) => item.message === 'Saved')).toHaveLength(2);
  });

  it(`shows the newest ${MAX_VISIBLE}; older ones wait behind "+N more", which shows them (none is dropped)`, () => {
    render(<Toaster />);
    act(() => {
      for (const n of [1, 2, 3, 4, 5]) toast.info(`Notice ${n}`);
    });
    expect(getToasts()).toHaveLength(5);
    expect(shown()).toEqual(['Notice 3', 'Notice 4', 'Notice 5']);
    expect(moreRow()).toHaveTextContent(t('ui.toast.more', { count: 2 }));
    fireEvent.click(within(moreRow() as HTMLElement).getByRole('button', { name: t('ui.toast.showMore', { more: t('ui.toast.moreShort', { count: 2 }) }) }));
    expect(shown()).toEqual(['Notice 1', 'Notice 2', 'Notice 3', 'Notice 4', 'Notice 5']);
    expect(moreRow()).toBeNull();
  });

  it("a toast's link is the app's own kind of link when it is given one, else a plain link to the page; pressing it closes the toast", () => {
    const went: string[] = [];
    // As the router's Link: the handler it is given first, then the navigation instead of the browser's.
    const AppLink = ({ to, onClick, ...rest }: { to: string; onClick?: (e: MouseEvent<HTMLAnchorElement>) => void }) => (
      <a
        {...rest}
        href={`/app${to}`}
        onClick={(e) => {
          onClick?.(e);
          e.preventDefault();
          went.push(to);
        }}
      />
    );
    const { rerender } = render(<Toaster link={AppLink} />);
    act(() => toast.error('The ID r1 is taken', { to: '/routes/r1', label: 'Open Route r1' }));
    fireEvent.click(screen.getByRole('link', { name: 'Open Route r1' }));
    expect(went).toEqual(['/routes/r1']);
    expect(getToasts()).toEqual([]);

    rerender(<Toaster />);
    act(() => toast.error('The ID r1 is taken', { to: '/routes/r1', label: 'Open Route r1' }));
    expect(screen.getByRole('link', { name: 'Open Route r1' })).toHaveAttribute('href', '#/routes/r1');
  });

  it('a waiting toast\'s time does not run: it gets its whole time once it shows', () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => {
      toast.error('APISIX refused: etcd down');
      for (const n of [1, 2, 3]) toast.info(`Notice ${n}`);
    });
    expect(shown()).toEqual(['Notice 1', 'Notice 2', 'Notice 3']);
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    // The infos ran out (5 s); the error was waiting all along.
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(shown()).toEqual(['APISIX refused: etcd down']);
    act(() => {
      vi.advanceTimersByTime(9000);
    });
    expect(shown()).toEqual(['APISIX refused: etcd down']);
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(shown()).toEqual([]);
  });

  it('while a dialog is open only the newest shows; an error raised then shows, for its whole time, after it closes', () => {
    vi.useFakeTimers();
    const { rerender } = render(withDialog(true));
    act(() => {
      toast.error('APISIX refused: etcd down');
      toast.info('Copied');
    });
    expect(shown()).toEqual(['Copied']);
    expect(document.querySelector('.ui-toast-viewport')).toHaveClass('ui-toast-viewport--modal');
    expect(moreRow()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(11000);
    });
    // The reviewer's sequence: 11 s later the error was never shown, so it is still to come.
    expect(getToasts().map((item) => item.message)).toEqual(['APISIX refused: etcd down']);
    rerender(withDialog(false));
    expect(shown()).toEqual(['APISIX refused: etcd down']);
    expect(document.querySelector('.ui-toast-viewport')).not.toHaveClass('ui-toast-viewport--modal');
    act(() => {
      vi.advanceTimersByTime(9500);
    });
    expect(shown()).toEqual(['APISIX refused: etcd down']);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(shown()).toEqual([]);
  });

  // Task 16b item 157: what waits behind "+N more" has not been seen: the row is never dismissed, and says what waits.
  it('"+N more" says how many errors wait, on the row and in its button\'s name, and says it again when the count changes', () => {
    render(<Toaster />);
    act(() => {
      toast.error('APISIX refused: etcd down');
      for (const n of [1, 2, 3]) toast.info(`Notice ${n}`);
    });
    const row = moreRow() as HTMLElement;
    expect(row).toHaveTextContent(t('ui.toast.moreError', { more: t('ui.toast.moreOne') }));
    expect(within(row).getByRole('button', { name: t('ui.toast.showMore', { more: t('ui.toast.moreError', { more: t('ui.toast.moreShort', { count: 1 }) }) }) })).toHaveTextContent(t('ui.toast.show'));
    const message = row.querySelector('.ui-toast__message') as HTMLElement;
    expect(message).toHaveAttribute('aria-live', 'polite');
    act(() => toast.info('Notice 4'));
    expect(moreRow()).toHaveTextContent(t('ui.toast.moreError', { more: t('ui.toast.more', { count: 2 }) }));
    act(() => {
      for (const item of getToasts()) dismissToast(item.id);
    });
    act(() => {
      toast.error('Refused once');
      toast.error('Refused twice');
      for (const n of [1, 2, 3]) toast.info(`Notice ${n}`);
    });
    expect(moreRow()).toHaveTextContent(t('ui.toast.moreErrors', { more: t('ui.toast.more', { count: 2 }), errors: 2 }));
  });

  it('Escape on the "+N more" row, or a swipe of it, shows what waits; nothing is dismissed', () => {
    render(<Toaster />);
    act(() => {
      toast.error('APISIX refused: etcd down');
      for (const n of [1, 2, 3]) toast.info(`Notice ${n}`);
    });
    const row = moreRow() as HTMLElement;
    row.focus();
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(getToasts()).toHaveLength(4);
    expect(shown()).toEqual(['APISIX refused: etcd down', 'Notice 1', 'Notice 2', 'Notice 3']);

    act(() => toast.info('Notice 4'));
    act(() => {
      for (const item of getToasts().slice(0, 2)) dismissToast(item.id);
    });
    act(() => {
      for (const n of [5, 6, 7]) toast.info(`Notice ${n}`);
    });
    const again = moreRow() as HTMLElement;
    Object.assign(again, { setPointerCapture: () => {}, hasPointerCapture: () => true, releasePointerCapture: () => {} });
    fireEvent.pointerDown(again, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(again, { clientX: 30, clientY: 0 });
    fireEvent.pointerMove(again, { clientX: 120, clientY: 0 });
    fireEvent.pointerUp(again, { clientX: 120, clientY: 0 });
    expect(getToasts()).toHaveLength(6);
    expect(shown()).toEqual(['Notice 2', 'Notice 3', 'Notice 4', 'Notice 5', 'Notice 6', 'Notice 7']);
  });

  // Final wave O4: the "+N more" row goes once it shows what waits; the focus it had goes to the first toast it revealed.
  it('"Show" pressed from the keyboard, or Escape on the row: focus goes to the first toast it revealed, not body; a swipe with focus elsewhere moves none', async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="field" />
        <Toaster />
      </>,
    );
    const toastOf = (message: string) => [...document.querySelectorAll<HTMLElement>('.ui-toast')].find((el) => el.textContent?.includes(message));
    act(() => {
      for (const n of [1, 2, 3, 4, 5]) toast.info(`Notice ${n}`);
    });
    within(moreRow() as HTMLElement).getByRole('button', { name: t('ui.toast.showMore', { more: t('ui.toast.moreShort', { count: 2 }) }) }).focus();
    await user.keyboard('{Enter}');
    expect(moreRow()).toBeNull();
    expect(toastOf('Notice 1')).toHaveFocus();

    act(() => {
      for (const item of getToasts()) dismissToast(item.id);
    });
    act(() => {
      for (const n of [6, 7, 8, 9]) toast.info(`Notice ${n}`);
    });
    const row = moreRow() as HTMLElement;
    row.focus();
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(toastOf('Notice 6')).toHaveFocus();

    act(() => {
      for (const item of getToasts()) dismissToast(item.id);
    });
    act(() => {
      for (const n of [10, 11, 12, 13]) toast.info(`Notice ${n}`);
    });
    const field = screen.getByRole('textbox', { name: 'field' });
    field.focus();
    const again = moreRow() as HTMLElement;
    Object.assign(again, { setPointerCapture: () => {}, hasPointerCapture: () => true, releasePointerCapture: () => {} });
    fireEvent.pointerDown(again, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(again, { clientX: 30, clientY: 0 });
    fireEvent.pointerMove(again, { clientX: 120, clientY: 0 });
    fireEvent.pointerUp(again, { clientX: 120, clientY: 0 });
    expect(shown()).toEqual(['Notice 10', 'Notice 11', 'Notice 12', 'Notice 13']);
    expect(field).toHaveFocus();
  });

  // Task 16b item 166: Escape typed elsewhere (a field, the code editor's completion) is not a dismissal.
  it('Escape pressed outside the toasts dismisses none; Escape on a toast dismisses that one', () => {
    render(
      <>
        <input aria-label="search" />
        <Toaster />
      </>,
    );
    act(() => {
      toast.error('APISIX refused: etcd down');
      toast.info('Copied');
    });
    const field = screen.getByRole('textbox', { name: 'search' });
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(getToasts().map((item) => item.message)).toEqual(['APISIX refused: etcd down', 'Copied']);
    const copied = [...document.querySelectorAll<HTMLElement>('.ui-toast')].find((el) => el.textContent?.includes('Copied')) as HTMLElement;
    copied.focus();
    fireEvent.keyDown(copied, { key: 'Escape' });
    expect(getToasts().map((item) => item.message)).toEqual(['APISIX refused: etcd down']);
  });

  // Fix round 1, F1: an Escape that is not about a toast is left to what it is about, as with no toast on screen.
  it('Escape outside the toasts is not marked handled: a field still sees it, and a CodeMirror Escape binding runs', async () => {
    const { EditorView, keymap } = await import('@codemirror/view');
    const { EditorState } = await import('@codemirror/state');
    let escapes = 0;
    render(<Toaster />);
    const host = document.body.appendChild(document.createElement('div'));
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: '{}', extensions: [keymap.of([{ key: 'Escape', run: () => ((escapes += 1), true) }])] }),
    });
    act(() => toast.error('Fix 1 problem before saving'));
    view.contentDOM.focus();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    view.contentDOM.dispatchEvent(event);
    expect(escapes).toBe(1);
    expect(getToasts().map((item) => item.message)).toEqual(['Fix 1 problem before saving']);
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    const plain = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    field.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    view.destroy();
    host.remove();
    field.remove();
  });

  it('a dialog opened before a toast closes on the first Escape, and the toast stays', () => {
    const closed = vi.fn();
    function Page() {
      return (
        <>
          <Toaster />
          <Dialog open onClose={closed} title="Route web as JSON">
            <button type="button">Copy</button>
          </Dialog>
        </>
      );
    }
    render(<Page />);
    act(() => toast.info('Copied'));
    const copy = screen.getByRole('button', { name: 'Copy' });
    copy.focus();
    fireEvent.keyDown(copy, { key: 'Escape' });
    expect(closed).toHaveBeenCalledTimes(1);
    expect(getToasts().map((item) => item.message)).toEqual(['Copied']);
  });

  it('a menu opened before a toast closes on the first Escape, and the toast stays', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Toaster />
        <Menu trigger={<button type="button">Actions</button>} items={[{ id: 'edit', label: 'Edit', onSelect: () => {} }]} />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    act(() => toast.info('Copied'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(getToasts().map((item) => item.message)).toEqual(['Copied']);
  });

  // Fix round 2, R1.1: a tooltip holds no focus, so it takes its Escape itself: the first one closes it, and nothing else.
  describe('a keyboard-opened tooltip and Escape', () => {
    function Page({ inDialog }: { inDialog: boolean }) {
      const button = <Button icon={<Pencil size={14} />} aria-label="Edit route" />;
      return (
        <TooltipProvider>
          <Toaster />
          {inDialog ? (
            <Dialog open onClose={closed} title="Route web">
              <input aria-label="first" />
              {button}
            </Dialog>
          ) : (
            <>
              <input aria-label="first" />
              {button}
            </>
          )}
        </TooltipProvider>
      );
    }
    const closed = vi.fn();
    afterEach(() => closed.mockReset());

    it.each([
      ['on a page, with a toast showing', false, true],
      ['in a dialog, with a toast showing', true, true],
      ['in a dialog, with no toast', true, false],
    ])('%s: the first Escape closes the tooltip only', async (_, inDialog, withToast) => {
      const user = userEvent.setup();
      render(<Page inDialog={inDialog} />);
      screen.getByRole('textbox', { name: 'first' }).focus();
      await user.tab();
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Edit route');
      if (withToast) act(() => toast.info('Copied'));
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      expect(closed).not.toHaveBeenCalled();
      if (withToast) expect(getToasts().map((item) => item.message)).toEqual(['Copied']);
      if (inDialog) {
        await user.keyboard('{Escape}');
        expect(closed).toHaveBeenCalledTimes(1);
      }
      // The Escape the tooltip took leaves nothing behind in the toast: its close works at once.
      if (withToast) {
        fireEvent.click(screen.getByRole('button', { name: t('ui.toast.dismiss'), hidden: true }));
        expect(getToasts()).toEqual([]);
      }
    });
  });

  // UI-7: Radix takes the pointer from what was there before a dialog, so a press on the toast's ✕ fell
  // through to the page behind and closed the dialog, with what was typed in it.
  it('a toast raised before a dialog opened can be dismissed over it, and the dialog stays', async () => {
    const user = userEvent.setup();
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Toaster />
          <Button onClick={() => setOpen(true)}>Open</Button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Replace certificate">
            <input aria-label="pem" />
          </Dialog>
        </>
      );
    }
    render(<Page />);
    act(() => toast.error('PUT failed'));
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.type(screen.getByRole('textbox', { name: 'pem' }), 'typed');
    await user.click(screen.getByRole('button', { name: t('ui.toast.dismiss'), hidden: true }));
    expect(getToasts()).toEqual([]);
    expect(screen.getByRole('textbox', { name: 'pem' })).toHaveValue('typed');
  });

  // UI-8: the pointer or focus on a toast stops the clock; when that toast was the last, it stayed stopped.
  describe('after the last toast is dismissed', () => {
    const closeButton = () => screen.getByRole('button', { name: t('ui.toast.dismiss') });
    const swipe = (el: HTMLElement) => {
      Object.assign(el, { setPointerCapture: () => {}, hasPointerCapture: () => true, releasePointerCapture: () => {} });
      const touch = { pointerType: 'touch', button: 0, clientY: 0 };
      fireEvent.pointerDown(el, { ...touch, clientX: 0 });
      for (const clientX of [30, 120]) fireEvent.pointerMove(el, { ...touch, clientX });
      fireEvent.pointerUp(el, { ...touch, clientX: 120 });
    };
    it.each([
      [
        'its ✕, the pointer on it',
        (el: HTMLElement) => {
          fireEvent.pointerMove(el);
          act(() => closeButton().focus());
          fireEvent.click(closeButton());
        },
      ],
      ['a swipe', swipe],
    ])('with %s, the next one goes by itself as usual', (_how, dismiss) => {
      vi.useFakeTimers();
      render(<Toaster />);
      act(() => toast.error('first'));
      dismiss(document.querySelector<HTMLElement>('.ui-toast') as HTMLElement);
      expect(getToasts()).toEqual([]);
      act(() => toast.success('second'));
      expect(shown()).toEqual(['second']);
      act(() => void vi.advanceTimersByTime(3900));
      expect(shown()).toEqual(['second']);
      act(() => void vi.advanceTimersByTime(200));
      expect(shown()).toEqual([]);
    });

    it('focus goes back to where it was before it entered the toasts: with the pointer, and with F8 and the keyboard', async () => {
      const user = userEvent.setup();
      render(
        <>
          <input aria-label="field" />
          <Toaster />
        </>,
      );
      const field = screen.getByRole('textbox', { name: 'field' });
      act(() => toast.error('first'));
      await user.type(field, 'half');
      await user.click(closeButton());
      expect(getToasts()).toEqual([]);
      expect(field).toHaveFocus();

      act(() => {
        toast.error('second');
        toast.error('third');
      });
      await user.keyboard('{F8}{Tab}{Tab}{Enter}');
      expect(getToasts()).toHaveLength(1);
      // One is left: focus stays with the toasts.
      expect(field).not.toHaveFocus();
      await user.keyboard('{Tab}{Tab}{Enter}');
      expect(getToasts()).toEqual([]);
      expect(field).toHaveFocus();

      // Nowhere, when it came from nowhere: a field left long ago would bring up a phone's keyboard.
      field.blur();
      act(() => toast.error('fourth'));
      await user.click(closeButton());
      expect(document.body).toHaveFocus();
    });

    it('focus that was elsewhere stays there', () => {
      render(
        <>
          <input aria-label="first" />
          <input aria-label="second" />
          <Toaster />
        </>,
      );
      act(() => toast.error('refused'));
      screen.getByRole('textbox', { name: 'first' }).focus();
      closeButton().focus();
      screen.getByRole('textbox', { name: 'second' }).focus();
      act(() => dismissToast(getToasts()[0]?.id ?? 0));
      expect(screen.getByRole('textbox', { name: 'second' })).toHaveFocus();
    });
  });

  describe('one of several goes', () => {
    const toastOf = (message: string) => [...document.querySelectorAll<HTMLElement>('.ui-toast')].find((el) => el.textContent?.includes(message)) as HTMLElement;
    /** A field with focus, and two toasts: "first", with a link, and "second". */
    function setup() {
      vi.useFakeTimers();
      render(
        <>
          <main tabIndex={-1}>
            <input aria-label="field" />
          </main>
          <Toaster />
        </>,
      );
      const field = screen.getByRole('textbox', { name: 'field' });
      field.focus();
      act(() => {
        toast.error('first', { to: '/routes/r1', label: 'Open' });
        toast.success('second');
      });
      return field;
    }
    /** A press as browsers make it: it takes the focus, unless its mousedown is prevented. */
    const press = (el: HTMLElement) => {
      fireEvent.pointerMove(el);
      if (fireEvent.mouseDown(el)) act(() => el.focus());
      fireEvent.click(el);
    };
    /** The pointer leaves the toasts; jsdom does not say so by itself. */
    const leave = () => fireEvent.pointerLeave(document.querySelector('.ui-toast-viewport')?.parentElement as HTMLElement);

    it.each([
      ['its ✕', () => within(toastOf('first')).getByRole('button', { name: t('ui.toast.dismiss') })],
      ['its link', () => screen.getByRole('link', { name: 'Open' })],
    ])('by a press on %s: the field keeps the keyboard, and the other toast still goes by itself', (_what, pressed) => {
      const field = setup();
      press(pressed());
      expect(shown()).toEqual(['second']);
      expect(field).toHaveFocus();
      leave();
      act(() => void vi.advanceTimersByTime(4100));
      expect(shown()).toEqual([]);
    });

    it('dragged off with the mouse, whose press gave it the focus: the field gets it back, and the other toast still goes by itself', () => {
      const field = setup();
      const first = toastOf('first');
      Object.assign(first, { setPointerCapture: () => {}, hasPointerCapture: () => true, releasePointerCapture: () => {} });
      const mouse = { pointerType: 'mouse', button: 0, clientY: 0 };
      fireEvent.pointerDown(first, { ...mouse, clientX: 0 });
      act(() => first.focus());
      for (const clientX of [30, 120]) fireEvent.pointerMove(first, { ...mouse, clientX });
      fireEvent.pointerUp(first, { ...mouse, clientX: 120 });
      expect(shown()).toEqual(['second']);
      expect(field).toHaveFocus();
      leave();
      act(() => void vi.advanceTimersByTime(4100));
      expect(shown()).toEqual([]);
    });
  });

  it('a page-bound refusal that goes with its page while focus is in it: focus goes to the new page, not to body', () => {
    const page = (name: string) => (
      <>
        <main tabIndex={-1}>
          <input key={name} aria-label={name} />
        </main>
        <Toaster />
      </>
    );
    act(() => setToastPage('/routes/r1'));
    const { rerender } = render(page('uri'));
    screen.getByRole('textbox', { name: 'uri' }).focus();
    act(() => toast.error('Fix 1 problem before saving', { pageBound: true }));
    act(() => screen.getByRole('button', { name: t('ui.toast.dismiss') }).focus());
    rerender(page('hosts'));
    act(() => setToastPage('/services/s1'));
    expect(getToasts()).toEqual([]);
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('a page-bound refusal goes when the user moves to another page; every other toast stays, errors included', () => {
    render(<Toaster />);
    act(() => setToastPage('/routes/new'));
    act(() => {
      toast.success('Created route web');
      toast.error('Fix 1 problem before saving', { pageBound: true });
      toast.error("Can't delete: used by route shop");
      toast.info('Copied');
    });
    act(() => setToastPage('/routes/r1'));
    expect(getToasts().map((item) => item.message)).toEqual(['Created route web', "Can't delete: used by route shop", 'Copied']);
    // A page-bound one raised on the page the user is on stays while they are there.
    act(() => toast.error('Fix 2 problems before saving', { pageBound: true }));
    act(() => setToastPage('/routes/r1'));
    expect(getToasts().map((item) => item.message)).toContain('Fix 2 problems before saving');
    act(() => setToastPage('/services'));
    expect(getToasts().map((item) => item.message)).not.toContain('Fix 2 problems before saving');
    expect(screen.getByText("Can't delete: used by route shop")).toBeInTheDocument();
  });
});
