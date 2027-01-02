// Where requests go: a fixed list of nodes, or the nodes a service registry reports. The switch
// between the two removes the other's fields (APISIX takes exactly one), and puts back what it removed
// from its own side before (useRemoved.ts). Discovery with nothing in its fields, yet or any more, is editing
// state, kept through a tab switch until the editing session ends (useSessionViewState), since the upstream
// then holds neither; locked, the stored value decides.
import { isObj } from '../api/sanitize';
import { setPath, setPathRaw } from '../editor/draft';
import { t } from '../i18n';
import { Segmented, useLocked, useSessionViewState } from '../ui';
import { ActionWarning } from './ActionWarning';
import { Discovery } from './Discovery';
import { IssueLine } from './fields';
import { portByScheme } from './meta';
import { str, type SectionProps } from './values';
import { rowsOf, usesDiscovery } from './nodes';
import { NodesTable } from './NodesTable';
import { useRemoved } from './useRemoved';

type Mode = 'nodes' | 'discovery';
const DISCOVERY_FIELDS = ['discovery_type', 'service_name', 'discovery_args'];

export function NodesSection(p: SectionProps) {
  const { value, onChange, issues } = p;
  const locked = useLocked();
  const [chosen, setChosen] = useSessionViewState<Mode | undefined>('upstream.target', undefined);
  const { remove, putBack } = useRemoved('target');
  const neither = value.nodes === undefined && !usesDiscovery(value);
  const mode: Mode = usesDiscovery(value) ? 'discovery' : neither && !locked ? (chosen ?? 'nodes') : 'nodes';
  // APISIX stores an upstream whose node list is empty (only its schema and check_upstream_conf
  // could refuse it, and neither does), so it is not an issue; but nothing answers until a node is
  // added, which is worth saying, locked or not.
  const noNodes = mode === 'nodes' && value.nodes !== undefined && rowsOf(value.nodes).length === 0;
  // So it does with nodes beside a service name alone: it reads the name first, and has no registry to ask
  // for it (set_by_route, upstream.lua 402–408). With a discovery type as well, the schema refuses it.
  const stray = mode === 'nodes' && value.discovery_type === undefined ? str(value.service_name) : undefined;

  function switchTo(next: string) {
    if (next === mode) return;
    setChosen(next as Mode);
    if (next === 'discovery') {
      onChange(putBack(remove(value, 'nodes', [['nodes']]), 'discovery'));
    } else {
      const up = putBack(remove(value, 'discovery', DISCOVERY_FIELDS.map((key) => [key])), 'nodes');
      onChange(up.nodes === undefined ? setPathRaw(up, ['nodes'], []) : up);
    }
  }

  return (
    <div className="up-nodes">
      {!locked && (
        <Segmented
          label={t('up.target')}
          value={mode}
          onChange={switchTo}
          options={[
            { value: 'nodes', label: t('up.target.nodes') },
            { value: 'discovery', label: t('up.target.discovery') },
          ]}
        />
      )}
      {mode === 'nodes' ? (
        <NodesTable {...p} />
      ) : (
        <Discovery
          {...p}
          onChange={(up) => {
            setChosen('discovery');
            onChange(up);
          }}
        />
      )}
      {noNodes && <p className="up-warn">{t('up.nodes.emptyNote')}</p>}
      {stray && (
        <ActionWarning
          text={t('up.nodes.strayService', { name: stray })}
          action={t('up.nodes.strayServiceRemove')}
          onAct={() => onChange(setPath(value, ['service_name'], undefined))}
          within=".up-nodes"
          focus='[role="radio"][aria-checked="true"]'
        />
      )}
      {issues
        .filter((issue) => issue.path === 'nodes')
        .map((issue) => (
          <IssueLine key={issue.message} message={issue.message} />
        ))}
      {mode === 'nodes' && !locked && (
        <p className="up-help">
          {t('up.nodes.help')} {t(portByScheme(value.scheme, p.subsystem) === undefined ? 'up.nodes.portNeeded' : 'up.nodes.portByScheme')}
        </p>
      )}
      {mode === 'nodes' && !locked && isObj(value.nodes) && <p className="up-help">{t('up.nodes.mapNote')}</p>}
    </div>
  );
}
