// The editor's overlays (moved out of Editor.tsx unchanged): leaving with unsaved work, a tab change
// that would drop held input, Discard, a save conflict, Save anyway's question, a new key, View JSON and Delete. Editor.tsx
// owns the state; these only show it and hand the choice back.
import type { Item, Kind, Obj, Parent, PluginInfo } from '../api/types';
import { NewKeyDialog } from '../connection/NewKeyDialog';
import { t } from '../i18n';
import { DeleteResourceDialog, ViewJsonDialog } from '../pages/RowActions';
import { registry, type Ctx } from '../resources/registry';
import type { PendingEntry } from '../ui';
import { ConflictDialog } from './ConflictDialog';
import { DiscardDialog, PendingDialog } from './DiscardDialog';
import { keepsCleanCerts, keepsTheirCerts } from './save';
import { SaveAnywayDialog } from './SaveAnyway';
import type { SaveAnyway } from './useSaveAnyway';
import type { ActiveTab } from './useActiveTab';
import type { LeaveGuard } from './useLeaveGuard';

export interface EditorDialogsProps {
  kind: Kind;
  parent?: Parent;
  ctx: Ctx;
  /** The object's name as the header shows it. */
  name: string;
  /** The stored object (View JSON, Delete, and the conflict's "loaded" side); undefined while creating. */
  original?: Item;
  /** What a save would send; the conflict dialog says which of an SSL's certificates it leaves as they are. */
  draft: Obj;
  /** The kind's scope's plugin list, for masking secrets in the conflict diff. */
  plugins: Record<string, PluginInfo> | undefined;
  /** Leaving the page with unsaved work, or a tab change through the URL, held by the leave guard. */
  guard: LeaveGuard;
  saving: boolean;
  /** A chosen tab change waiting while the tab holds input (`pending`). */
  tabState: Pick<ActiveTab, 'asking' | 'confirmSwitch' | 'cancelSwitch'>;
  pending: PendingEntry[];
  /** The ⋯ menu's, Discard's and the failure banner's dialog, if one is open. */
  dialog?: 'json' | 'delete' | 'discard' | 'key';
  closeDialog: () => void;
  /** The connection has a key that APISIX takes. */
  onKeyChanged: () => void;
  /** Discard confirmed. */
  onDiscard: () => void;
  /** The server's item when a save found it changed; Overwrite, Reload or Cancel. */
  conflict?: Item;
  /** The user agreed to overwrite an earlier version of it. */
  conflictAgain?: boolean;
  onOverwrite: () => void;
  onReload: (theirs: Item) => void;
  onCancelConflict: () => void;
  /** After a confirmed Delete. */
  onDeleted: () => void;
  /** Save anyway's question (asked once per editing session). */
  anyway: SaveAnyway;
}

export function EditorDialogs(p: EditorDialogsProps) {
  const singular = registry[p.kind].singular;
  const { guard, tabState } = p;
  return (
    <>
      <DiscardDialog open={guard.blocked === 'leave'} name={p.name} saving={p.saving} onConfirm={guard.leave} onCancel={guard.stay} />
      <PendingDialog
        open={tabState.asking || guard.blocked === 'tab'}
        kind={singular}
        pending={p.pending}
        onConfirm={guard.blocked === 'tab' ? guard.leave : tabState.confirmSwitch}
        onCancel={guard.blocked === 'tab' ? guard.stay : tabState.cancelSwitch}
      />
      <DiscardDialog open={p.dialog === 'discard'} name={p.name} onConfirm={p.onDiscard} onCancel={p.closeDialog} />
      {p.conflict && p.original && (
        <ConflictDialog
          kind={singular}
          name={p.name}
          resource={p.kind}
          plugins={p.plugins}
          id={p.original.id}
          loaded={p.original.value}
          theirs={p.conflict.value}
          again={p.conflictAgain}
          keepsCerts={keepsTheirCerts(p.kind, p.draft, p.original.value, p.conflict.value)}
          keepsClean={keepsCleanCerts(p.kind, p.draft, p.original.value, p.conflict.value)}
          onOverwrite={p.onOverwrite}
          onReload={() => p.conflict && p.onReload(p.conflict)}
          onCancel={p.onCancelConflict}
        />
      )}
      {p.original && p.dialog === 'json' && (
        <ViewJsonDialog open onClose={p.closeDialog} title={t('json.title', { kind: singular, name: p.name })} kind={p.kind} id={p.original.id} value={p.original.value} />
      )}
      <SaveAnywayDialog anyway={p.anyway} />
      {p.dialog === 'key' && <NewKeyDialog onClose={p.closeDialog} onChanged={p.onKeyChanged} />}
      {p.original && p.dialog === 'delete' && (
        <DeleteResourceDialog open kind={p.kind} item={p.original} parent={p.parent} ctx={p.ctx} onClose={p.closeDialog} onDeleted={p.onDeleted} />
      )}
    </>
  );
}
