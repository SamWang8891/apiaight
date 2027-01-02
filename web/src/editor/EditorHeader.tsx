// The editor's sticky header: what the object is, whether it is locked, and the actions.
import { ArrowLeft, Braces, Copy, Ellipsis, Lock, Pencil, Trash2 } from 'lucide-react';
import { Fragment, type MouseEvent, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router';
import type { Item } from '../api/types';
import { t } from '../i18n';
import { IdCell } from '../resources/cells';
import { BackLink } from '../router/BackLink';
import { epochOf, formatAbsolute, formatRelative } from '../table/format';
import { StatusIgnored } from '../table/StatusCell';
import { TapTitle } from '../table/TapTitle';
import { useNow } from '../table/useNow';
import { Badge, BusySwitch, Button, Menu, Tooltip } from '../ui';
import { clipTitle } from '../ui/clipTitle';
import { usePhone } from '../ui/phone';

export interface EditorHeaderProps {
  title: string;
  /** The object's id; undefined while creating. */
  id?: string;
  back: { to: string; label: string };
  locked: boolean;
  isNew: boolean;
  dirty: boolean;
  /** The stored object, for the updated / created times. */
  original?: Item;
  /** For a copy: what it was copied from ("Copy of Route web"). */
  note?: string;
  /** The object this one belongs to (a credential's consumer), linked: "Consumer jo". */
  owner?: { kind: string; name: string; to: string };
  /**
   * Kinds with a status: whether the draft is enabled, and the switch's handler; `ignored` says why
   * the status does nothing for this object (ResourceDef.statusIgnored), which then has no switch.
   */
  status?: { enabled: boolean; ignored?: string; name: string; onChange: (enabled: boolean) => void };
  /** The key turned out read-only: Edit is unavailable, and while editing Save and Save anyway send nothing (api/write.ts), so they say so. */
  readOnly: boolean;
  saving: boolean;
  /** Save is impossible (the JSON tab holds text that doesn't parse). */
  saveBlocked: boolean;
  /** Save anyway, beside Save, while the frame offers it (SaveAnyway.tsx). */
  onSaveAnyway?: () => void;
  editRef: Ref<HTMLButtonElement>;
  /** Save and Save anyway, where focus goes back after a refused save when nothing nearer is there (focusBack.ts). */
  saveRef?: Ref<HTMLButtonElement>;
  anywayRef?: Ref<HTMLButtonElement>;
  onEdit: () => void;
  onSave: () => void;
  onDiscard: () => void;
  /** Undefined for a kind without Duplicate (ResourceDef.noDuplicate). */
  onDuplicate?: () => void;
  /** The ⋯ menu's Delete, named for what it does (Reset, for plugin metadata). */
  deleteLabel?: string;
  onViewJson: () => void;
  onDelete: () => void;
}

/**
 * A name that can go on in a second line after a mark inside it, where browsers break none:
 * "m_" and "consumer", not "m_consume" and "r".
 */
function breakable(name: string): ReactNode {
  return (name.match(/[^_.:/@]*[_.:/@]+|[^_.:/@]+/g) ?? [name]).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** Updated 4m ago · Created 2026-11-14 09:30:05, from the stored object. */
function Times({ item }: { item: Item }) {
  const updated = epochOf(item.value.update_time);
  const created = epochOf(item.value.create_time);
  const age = useNow((now) => formatRelative(updated, now));
  return (
    <>
      {updated !== undefined && (
        <TapTitle title={formatAbsolute(updated)}>
          <time className="ed-meta__item" dateTime={new Date(updated * 1000).toISOString()}>
            {t('editor.updated', { time: age })}
          </time>
        </TapTitle>
      )}
      {created !== undefined && (
        <time className="ed-meta__item ed-meta__item--shrink" dateTime={new Date(created * 1000).toISOString()} {...clipTitle(t('editor.createdAt', { time: formatAbsolute(created) }))}>
          {t('editor.createdAt', { time: formatAbsolute(created) })}
        </time>
      )}
    </>
  );
}

/**
 * A press of Edit or Save, which take each other's place: the second click of a double click lands on
 * the one that came, and would undo the first. Only a click of its own counts (a key's has no count).
 */
const pressed = (act: () => void) => (e: MouseEvent) => {
  if (e.detail <= 1) act();
};

/**
 * Left: back to the list, the name, the id (copyable), Locked / Editing, and the status. Under them,
 * the times and "Unsaved changes". Right: Edit while locked; Discard and Save while editing (with
 * Save anyway between them while it is offered, so it stays in view however far down the refused
 * field is); the ⋯ menu for stored objects. Both states keep the same height, so unlocking moves nothing.
 *
 * On a phone the same parts make two: a bar that stays (back, the name, the actions), and under it
 * what tells of the object, which scrolls away (.ed-facts).
 */
export function EditorHeader({ editRef, saveRef, anywayRef, ...p }: EditorHeaderProps) {
  const phone = usePhone();
  const className = p.locked ? 'ed-head' : 'ed-head ed-head--editing';
  const edit = (
    <Button
      ref={editRef}
      variant="primary"
      icon={<Pencil size={14} />}
      disabled={p.readOnly}
      aria-keyshortcuts="E"
      onClick={pressed(p.onEdit)}
    >
      <>
        {t('editor.edit')}
        {!phone && (
          <kbd className="ed-kbd" aria-hidden="true">
            E
          </kbd>
        )}
      </>
    </Button>
  );

  const back = (
    <BackLink className="ed-back" to={p.back.to} aria-label={p.back.label} title={p.back.label}>
      <ArrowLeft size={phone ? 20 : 16} aria-hidden="true" />
    </BackLink>
  );
  const title = (
    <h1 className="ed-title" {...clipTitle(p.title)}>
      {phone ? breakable(p.title) : p.title}
    </h1>
  );
  const id = p.id !== undefined && (
    <span className="ed-id">
      <IdCell id={p.id} />
    </span>
  );
  const state = (
    <>
      {p.locked ? (
        <Badge tone="neutral" icon={<Lock />} title={t(phone ? 'editor.lockedHintPhone' : 'editor.lockedHint')}>
          {t('editor.locked')}
        </Badge>
      ) : (
        <Badge tone="accent" icon={<Pencil />}>
          {t('editor.editing')}
        </Badge>
      )}
      {p.status?.ignored !== undefined && <StatusIgnored why={p.status.ignored} />}
      {p.status && p.status.ignored === undefined && (
        <span className="ed-status">
          <Badge tone={p.status.enabled ? 'ok' : 'neutral'}>
            {p.status.enabled ? t('table.status.enabled') : t('table.status.disabled')}
          </Badge>
          {!p.locked && (
            // Busy, not disabled, while a save is out: it keeps focus (BusySwitch).
            <BusySwitch
              checked={p.status.enabled}
              busy={p.saving}
              busyText={t('editor.status.saving')}
              aria-label={t('table.status.toggle', { name: p.status.name })}
              onCheckedChange={p.status.onChange}
            />
          )}
        </span>
      )}
    </>
  );
  const facts = (
    <>
      {p.owner && (
        <span className="ed-meta__item ed-meta__item--shrink" {...clipTitle(`${p.owner.kind} ${p.owner.name}`)}>
          {p.owner.kind}{' '}
          <Link className="ed-owner mono" to={p.owner.to}>
            {p.owner.name}
          </Link>
        </span>
      )}
      {p.original && <Times item={p.original} />}
      {p.note !== undefined && (
        <span className="ed-meta__item ed-meta__item--shrink" {...clipTitle(p.note)}>
          {p.note}
        </span>
      )}
    </>
  );
  const unsaved = p.dirty && <span className="ed-meta__item ed-meta__dirty">{t('editor.unsaved')}</span>;
  const buttons = p.locked ? (
    p.readOnly ? (
      <Tooltip tap content={t('editor.readOnlyKey')}>
        {/* A disabled button gets no pointer or focus events; the wrapper carries the tooltip. */}
        <span className="ed-tipwrap" tabIndex={0}>
          {edit}
        </span>
      </Tooltip>
    ) : (
      edit
    )
  ) : (
    <>
      {/* Unavailable while a save runs, never disabled: whoever just pressed it keeps focus, and hears why (kit rule). */}
      {p.saving && (
        <span id="ed-saving-why" hidden>
          {t('editor.status.saving')}
        </span>
      )}
      <Button aria-disabled={p.saving || undefined} aria-describedby={p.saving ? 'ed-saving-why' : undefined} onClick={p.onDiscard}>
        {t('editor.discard')}
      </Button>
      {/*
        A key found read-only: nothing is sent (api/write.ts), so Save and Save anyway are
        unavailable where they are (aria-disabled keeps the focus of whoever just pressed one), with
        the reason; the draft stays to be copied out.
      */}
      {p.readOnly && (
        <span id="ed-readonly-why" hidden>
          {t('editor.readOnlySave')}
        </span>
      )}
      {p.onSaveAnyway && (
        <Button
          ref={anywayRef}
          aria-disabled={p.saving || p.readOnly || undefined}
          onClick={p.onSaveAnyway}
          aria-describedby={p.readOnly ? 'ed-readonly-why' : 'ed-anyway-why'}
        >
          {t('editor.anyway.action')}
        </Button>
      )}
      <Button
        ref={saveRef}
        variant="primary"
        loading={p.saving}
        disabled={p.saveBlocked}
        aria-disabled={p.readOnly || undefined}
        aria-describedby={p.readOnly ? 'ed-readonly-why' : undefined}
        aria-keyshortcuts="Meta+S Control+S"
        onClick={pressed(p.onSave)}
      >
        <>
          {p.isNew ? t('editor.create') : t('editor.save')}
          {p.dirty && <span className="ed-dot" aria-hidden="true" />}
        </>
      </Button>
    </>
  );
  const menu = !p.isNew && (
    <Menu
      trigger={<Button variant="ghost" icon={<Ellipsis size={phone ? 20 : 16} />} aria-label={t('editor.more')} />}
      items={[
        ...(p.onDuplicate ? [{ id: 'duplicate', label: t('action.duplicate'), icon: <Copy size={14} />, onSelect: p.onDuplicate }] : []),
        { id: 'json', label: t('action.viewJson'), icon: <Braces size={14} />, onSelect: p.onViewJson },
        { separator: true },
        { id: 'delete', label: p.deleteLabel ?? t('action.delete'), icon: <Trash2 size={14} />, danger: true, disabled: p.readOnly || p.saving, onSelect: p.onDelete },
      ]}
    />
  );

  if (phone) {
    return (
      <>
        <header className={p.onSaveAnyway ? `${className} ed-head--three` : className}>
          {back}
          {title}
          {/* Save anyway needs a line for the buttons: the menu then stays on the name's, before them in reading order too. */}
          {p.onSaveAnyway && menu}
          <div className="ed-actions">{buttons}</div>
          {!p.onSaveAnyway && menu}
        </header>
        <div className="ed-facts">
          <div className="ed-facts__state">
            {state}
            {unsaved}
          </div>
          <p className="ed-meta">
            {id}
            {facts}
          </p>
        </div>
      </>
    );
  }

  return (
    <header className={className}>
      <div className="ed-head__main">
        <div className="ed-head__line">
          {back}
          {title}
          {id}
          {state}
        </div>
        <p className="ed-meta">
          {facts}
          {unsaved}
        </p>
      </div>

      <div className="ed-actions">
        {buttons}
        {menu}
      </div>
    </header>
  );
}
