import { LoaderCircle, X } from 'lucide-react';
import { t } from '../i18n';
import { Button } from '../ui';
import type { SelectionBarProps } from './Footer';

/**
 * The selection's bar on a phone (Footer.tsx SelectionBar elsewhere): at the bottom of the screen, as long
 * as something is selected. While a bulk action runs, how far it got stands where the count does.
 */
export function SelectionDock({ count, actions, progress, onClear }: SelectionBarProps) {
  const selected = t('table.selected', { count });
  return (
    <div className="tbl-dock" role="group" aria-label={selected}>
      <div className="tbl-dock__count">
        <Button size="sm" variant="ghost" icon={<X size={18} />} aria-label={t('table.clearSelection')} disabled={progress !== undefined} onClick={onClear} />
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
