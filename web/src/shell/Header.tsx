import { Check, ChevronDown, LogOut, Monitor, Moon, Plus, Search, Server, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { ConnectState } from '../connection/ConnectPage';
import { useConnections, type SavedConnection } from '../connection/store';
import { hostOf } from '../connection/url';
import { t } from '../i18n';
import { kindFromSegment, pathFor } from '../router/paths';
import { Button, Menu, Tooltip, type MenuItem } from '../ui';
import { useTheme, type ThemeChoice } from './theme';
import { switchState } from './usePalette';
import { isMac } from './usePaletteHotkey';

export interface HeaderProps {
  /** Where the user is: the page title or a breadcrumb. */
  title?: ReactNode;
  /** Global search: the command palette's button (SearchTrigger). */
  search?: ReactNode;
}

export function Header({ title, search }: HeaderProps) {
  return (
    <header className="shell-header">
      <div className="shell-header__title">{title}</div>
      <div className="shell-header__tools">
        {search}
        <ConnectionSwitcher />
        <ThemeToggle />
      </div>
    </header>
  );
}

/**
 * Opens the command palette: a button styled as a search field, with the shortcut. Below 1180px wide
 * it keeps only the icon and the shortcut.
 */
export function SearchTrigger({ onOpen }: { onOpen: () => void }) {
  const mac = isMac();
  return (
    <button
      type="button"
      className="shell-search"
      aria-label={t('palette.open')}
      aria-haspopup="dialog"
      aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'}
      onClick={onOpen}
    >
      <Search className="shell-search__icon" size={14} aria-hidden="true" />
      <span className="shell-search__label">{t('palette.trigger')}</span>
      <kbd className="shell-search__key">{t(mac ? 'palette.shortcut.mac' : 'palette.shortcut.other')}</kbd>
    </button>
  );
}

/** Rides on its navigation, as a switch does (switchState): Connect disconnects once it is through. */
const DISCONNECT: ConnectState = { disconnect: true };

/** The connection's name with a menu of the others; in server-managed mode, this server. */
export function ConnectionSwitcher() {
  const { list, active, serverManaged, keyRequired } = useConnections();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  if (!active) return null;

  if (serverManaged) {
    return (
      <span className="shell-conn shell-conn--static">
        <Tooltip content={t('header.serverManaged')} tap>
          <span className="shell-conn__label" tabIndex={0}>
            <Server aria-hidden="true" size={14} />
            <span className="mono">{location.host}</span>
          </span>
        </Tooltip>
        {keyRequired && (
          <Button
            variant="ghost"
            size="sm"
            icon={<LogOut size={14} />}
            aria-label={t('header.disconnect')}
            onClick={() => void navigate('/connect', { state: DISCONNECT })}
          />
        )}
      </span>
    );
  }

  // Switching keeps the kind of page the user is on, as its list (an object ID means nothing elsewhere).
  // The switch rides on that navigation (switchState), as the palette's does: an editor's leave guard
  // holds both, and Stay cancels both (Task 16b, item 135).
  const listPath = pathFor(kindFromSegment(pathname.split('/')[1]) ?? 'routes');
  const label = (c: SavedConnection) => (c.name === hostOf(c.baseUrl) ? c.name : `${c.name} (${hostOf(c.baseUrl)})`);
  const items: MenuItem[] = [
    ...list.map(
      (c): MenuItem => ({
        id: c.id,
        label: label(c),
        icon: c.id === active.id ? <Check size={14} /> : undefined,
        onSelect: () => {
          // A connection without its key lands on Connect through the shell's guard, once switched.
          if (c.id !== active.id) void navigate(listPath, { state: switchState(c.id) });
        },
      }),
    ),
    { separator: true },
    { id: 'add', label: t('header.addConnection'), icon: <Plus size={14} />, onSelect: () => void navigate('/connect') },
    {
      id: 'disconnect',
      label: t('header.disconnect'),
      icon: <LogOut size={14} />,
      onSelect: () => void navigate('/connect', { state: DISCONNECT }),
    },
  ];

  const host = hostOf(active.baseUrl);
  return (
    <Menu
      items={items}
      trigger={
        <Button variant="ghost" className="shell-conn" aria-label={t('header.connection', { name: active.name, host })}>
          <span className="shell-conn__name">{active.name}</span>
          {/* A space between the two, so the text read as the label is "name host", as the name says. */}
          {active.name !== host && ' '}
          {active.name !== host && <span className="shell-conn__host mono">{host}</span>}
          <ChevronDown className="shell-conn__chevron" aria-hidden="true" size={14} />
        </Button>
      }
    />
  );
}

const THEMES: { value: ThemeChoice; icon: ReactNode }[] = [
  { value: 'light', icon: <Sun size={14} /> },
  { value: 'dark', icon: <Moon size={14} /> },
  { value: 'system', icon: <Monitor size={14} /> },
];

export function ThemeToggle() {
  const [choice, setChoice] = useTheme();
  return (
    <div className="shell-theme" role="group" aria-label={t('theme.label')}>
      {/* Icon-only kit buttons: each shows its label as a tooltip. */}
      {THEMES.map(({ value, icon }) => (
        <Button
          key={value}
          variant="ghost"
          size="sm"
          icon={icon}
          aria-label={t(`theme.${value}`)}
          aria-pressed={choice === value}
          className="shell-theme__option"
          onClick={() => setChoice(value)}
        />
      ))}
    </div>
  );
}
