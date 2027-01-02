import { LoaderCircle, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { t } from '../i18n';
import { Button } from '../ui';
import type { SelectionBarProps } from './Footer';

/** Keeps the bar's height in `--dock-h` on the page's root, for what it must not cover: the end of the list, and the toasts. */
function useHeightKnown() {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    const root = document.documentElement;
    if (!el || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => root.style.setProperty('--dock-h', `${el.offsetHeight}px`));
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--dock-h');
    };
  }, []);
  return bar;
}

/**
 * The selection's bar on a phone (Footer.tsx SelectionBar elsewhere): at the bottom of the screen, as long
 * as something is selected. While a bulk action runs, how far it got stands where the count does.
 */
export function SelectionDock({ count, actions, progress, onClear }: SelectionBarProps) {
  const bar = useHeightKnown();
  const selected = t('table.selected', { count });
  return (
    <div ref={bar} className="tbl-dock" role="group" aria-label={selected}>
      <div className="tbl-dock__count">
        <Button size="sm" variant="ghost" icon={<X size={18} />} aria-label={t('table.clearSelection')} aria-disabled={progress !== undefined} onClick={onClear} />
        <span role="status">
          {progress ? (
            <span className="tbl-dock__progress">
              <LoaderCircle className="ui-spin" size={16} aria-hidden="true" />
              {t('table.bulk.progress', progress)}
            </span>
          ) : (
            selected
          )}
        </span>
      </div>
      <div className="tbl-dock__actions">{actions}</div>
    </div>
  );
}
