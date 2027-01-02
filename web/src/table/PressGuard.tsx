import { Component, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { pressesSoFar, wasPressed } from '../ui/doubleTap';
import { dropStrayPress } from './strayPress';

/** How long a row has to be in its place before a press on its status switch counts: nobody sees it come and presses it sooner. */
const SETTLED = 300;

/** The rows as they were until a change. */
interface Before {
  /** Where each one was in the list. */
  places: { row: string | undefined; top: number; bottom: number }[];
  scrolled: number;
  /** Where the list began on the page. */
  top: number;
}

interface Change extends Before {
  at: number;
  /** How far it was scrolled right after: a list that gets shorter may be scrolled back. */
  then: number;
}

interface Props {
  list: RefObject<HTMLDivElement | null>;
  /** Another object with every change of the rows; undefined while none are shown. */
  rows: unknown;
  tabIndex: number | undefined;
  children: ReactNode;
}

const rowOf = (target: EventTarget) => (target as Element).closest<HTMLElement>('[data-row]')?.dataset.row;
/** Where the list begins on the screen, or would if its frame were not scrolled. */
const originOf = (list: HTMLElement) => list.getBoundingClientRect().top - list.scrollTop;
/** How far what scrolls the rows is scrolled: the window under the cards, the table's frame and the page around it. */
const scrolledBy = (list: HTMLElement) => window.scrollY + list.scrollTop + (list.closest('main')?.scrollTop ?? 0);

/**
 * The element around a list's rows. It ignores a press on a status switch that was meant for another row: the
 * switch changes a live object at once, and the rows move on their own, as when the list is loaded anew or a
 * filter takes one away. So the row has to have been in that place, under the pointer, for a moment (SETTLED),
 * and to be the one the press began on: where a finger is lifted decides what it presses. Keys act on the row
 * with the focus, and assistive technology on the one it names: neither is ever stopped. Of presses that follow
 * each other quickly see strayPress.ts.
 *
 * A class, as only a class is asked before the rows change (getSnapshotBeforeUpdate): where they are is read
 * once per change, while the page is still laid out, and compared only if there is a press.
 */
export class PressGuard extends Component<Props> {
  private changes: Change[] = [];
  private hadRows = false;
  private pressed: { row: string | undefined; early: boolean } | undefined;

  override componentDidMount(): void {
    this.changed({ places: [], scrolled: 0, top: 0 });
  }

  override getSnapshotBeforeUpdate(prev: Props): Before | null {
    const list = this.props.list.current;
    if (prev.rows === this.props.rows || !list) return null;
    const origin = originOf(list);
    const places = [...list.querySelectorAll<HTMLElement>('[data-row]')].map((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return { row: row.dataset.row, top: top - origin, bottom: bottom - origin };
    });
    const scrolled = scrolledBy(list);
    return { places, scrolled, top: origin + scrolled };
  }

  override componentDidUpdate(_props: Props, _state: unknown, before: Before | null): void {
    if (before) this.changed(before);
  }

  private changed(before: Before): void {
    const list = this.props.list.current;
    if (!list?.querySelector('[data-row]')) return;
    const first = !this.hadRows;
    this.hadRows = true;
    // Whoever has not pressed anything yet was not pressing where the list then came up.
    if (first && pressesSoFar() === 0) return;
    const [at, then] = [performance.now(), scrolledBy(list)];
    // A note over the list that comes or goes with the change moves every row, as scrolling back does. Not for one who has
    // pressed nothing yet: there it goes as the list has only just come.
    const scrolled = before.scrolled + (pressesSoFar() === 0 ? 0 : originOf(list) + then - before.top);
    this.changes = [...this.changes.filter((change) => at - change.at < SETTLED), { ...before, scrolled, at, then }];
  }

  /** Whether another row, or none, was in this place a moment ago. */
  private cameJustNow(row: string, e: PointerEvent): boolean {
    const recent = this.changes.filter(({ at }) => e.timeStamp - at < SETTLED);
    if (recent.length === 0) return false;
    const list = e.currentTarget as HTMLElement;
    const y = e.clientY - originOf(list);
    const now = scrolledBy(list);
    return recent.some(({ places, scrolled, then }) => {
      // Scrolled since by the person, which moves no row; or by the browser, to keep the row where it was on the screen.
      const ys = [y + scrolled - then, y + scrolled - now];
      return !places.some((was) => was.row === row && ys.some((y) => y >= was.top && y <= was.bottom));
    });
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    const row = rowOf(e.target);
    this.pressed = { row, early: row !== undefined && this.cameJustNow(row, e) };
  };

  private readonly onClick = (e: MouseEvent): void => {
    dropStrayPress(e);
    const pressed = this.pressed;
    this.pressed = undefined;
    if (!wasPressed(e)) return;
    if (!(e.target as Element).closest('.tbl-status [role="switch"]')) return;
    if (pressed && !pressed.early && pressed.row === rowOf(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  override render(): ReactNode {
    return (
      <div className="tbl-scroll" ref={this.props.list} tabIndex={this.props.tabIndex} onPointerDownCapture={this.onPointerDown} onClickCapture={this.onClick}>
        {this.props.children}
      </div>
    );
  }
}
