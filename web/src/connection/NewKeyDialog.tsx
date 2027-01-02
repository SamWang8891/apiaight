// A new key for the connection in use, asked for over the page that needs it, which stays (an editor with
// unsaved changes). The Connect page asks for one too, but takes the page with it.
import { forgetReadOnly } from '../api/write';
import { t } from '../i18n';
import { Dialog } from '../ui';
import { ConnectForm } from './ConnectPage';
import { useConnections } from './store';

export function NewKeyDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { active, changeKey } = useConnections();
  if (!active) return null;
  return (
    <Dialog open size="sm" title={t('connect.newKey.title', { name: active.name })} onClose={onClose}>
      <div className="connect-newkey">
        <ConnectForm
          target={active}
          onConnect={({ key = '' }, remember) => {
            changeKey(key, remember);
            forgetReadOnly(active.id);
            onChanged();
          }}
          submitLabel={t('connect.newKey.submit')}
          other={{ label: t('ui.cancel'), onClick: onClose }}
        />
      </div>
    </Dialog>
  );
}
