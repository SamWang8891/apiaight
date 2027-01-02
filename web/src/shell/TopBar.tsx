// The shell's frame on a phone (ui/phone.ts): a bar in place of the header, and what the sidebar holds in
// a menu that slides in over the page.
import { ChevronLeft, Menu as MenuIcon, Search, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useRef, useState, type MouseEvent } from 'react';
import { useLocation, useNavigate, type Location } from 'react-router';
import { useSupportsAll } from '../api/hooks';
import { t } from '../i18n';
import { BackLink } from '../router/BackLink';
import { kindFromSegment, pathFor } from '../router/paths';
import { Button } from '../ui';
import { isSecondTap } from '../ui/doubleTap';
import { ConnectionSwitcher, ThemeToggle } from './Header';
import { NAV_KINDS } from './nav';
import { Brand, Kinds, Versions } from './Sidebar';

export function TopBar({ onSearch }: { onSearch: () => void }) {
  return (
    <header className="shell-bar">
      <MenuDrawer />
      <Where />
      <ConnectionSwitcher />
      <Button variant="ghost" icon={<Search size={20} />} aria-label={t('palette.open')} aria-haspopup="dialog" onClick={onSearch} />
    </header>
  );
}

/** Where the user is: a list's name; on an object's page, only the way back to its list. */
function Where() {
  const [first, second, third, fourth] = useLocation().pathname.split('/').filter(Boolean);
  const kind = kindFromSegment(first);
  // No page lives there: the app's name, so that the bar is never blank.
  if (!kind) return <span className="shell-bar__where">{t('app.name')}</span>;
  const credential = kind === 'consumers' && third === 'credentials' && fourth !== undefined;
  const name = t(credential ? 'kind.credentials.plural' : `kind.${kind}.plural`);
  // The id as the address has it: already encoded.
  const list = credential ? `${pathFor('consumers')}/${second}?tab=credentials` : pathFor(kind);
  return (
    <nav className="shell-bar__where" aria-label={t('shell.breadcrumb')}>
      {second === undefined ? (
        <span aria-current="page">{name}</span>
      ) : (
        <BackLink className="shell-bar__back" to={list}>
          <ChevronLeft size={20} aria-hidden="true" />
          {name}
        </BackLink>
      )}
    </nav>
  );
}

/**
 * The menu button and the menu: the kinds with their counts, the theme, the versions. Modal; it closes on
 * a choice (the current page too), outside, with Escape and with its own button, and when the page
 * changes under it (the browser's Back). Focus then goes back to the menu button.
 */
function MenuDrawer() {
  const location = useLocation();
  const navigate = useNavigate();
  // Asked ahead, so that no kind this APISIX lacks goes from the open menu under a finger.
  useSupportsAll(NAV_KINDS);

  /** The page it was opened on: it is open only there. */
  const [openOn, setOpenOn] = useState<Location>();
  if (openOn && openOn !== location) setOpenOn(undefined);

  // The link chosen, followed once the menu has gone and focus is back on its button: a question an editor
  // with unsaved changes then asks opens over the page alone, and gives focus back to that button.
  const chosen = useRef<string | undefined>(undefined);
  const choose = (e: MouseEvent) => {
    const link = (e.target as Element).closest('a');
    // With a key held it is the browser's (a new tab), as for every link of the router's.
    if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    // The logo comes up where the menu button is: the second tap of a double one chooses nothing.
    if (isSecondTap(e)) return;
    chosen.current = link.hash.slice(1);
    setOpenOn(undefined);
  };

  const button = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root open={openOn === location} onOpenChange={(open) => setOpenOn(open ? location : undefined)}>
      <Dialog.Trigger asChild>
        <Button ref={button} variant="ghost" icon={<MenuIcon size={20} />} aria-label={t('shell.menu')} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="shell-scrim" />
        <Dialog.Content
          ref={content}
          className="shell-drawer"
          aria-describedby={undefined}
          onClickCapture={choose}
          onOpenAutoFocus={(e) => {
            // On the kind the user is in, which also scrolls it into view.
            const current = content.current?.querySelector<HTMLElement>('[aria-current="page"]');
            if (!current) return;
            e.preventDefault();
            current.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            button.current?.focus({ preventScroll: true });
            const to = chosen.current;
            chosen.current = undefined;
            // To the page one is on: no second entry in the history, as with any link.
            if (to !== undefined) void navigate(to, { replace: to === location.pathname + location.search });
          }}
        >
          <div className="shell-drawer__head">
            <Dialog.Title className="shell-sr-only">{t('shell.menu')}</Dialog.Title>
            <Brand />
            <Dialog.Close asChild>
              <Button variant="ghost" icon={<X size={20} />} aria-label={t('ui.close')} />
            </Dialog.Close>
          </div>
          <Kinds />
          <div className="shell-drawer__theme">
            <span aria-hidden="true">{t('theme.label')}</span>
            <ThemeToggle />
          </div>
          <Versions />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
