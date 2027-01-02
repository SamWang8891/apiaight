// "At a glance" of what has an upstream of its own: its health checks, where APISIX does not run them in full.
import { screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { ctxOf, itemOf } from '../test/ctx';
import { renderTab } from '../test/tab';
import { registry, type TabProps } from './registry';

beforeAll(async () => {
  await Promise.all([import('./routes/bodies'), import('./stream_routes/bodies'), import('./services/bodies')]);
});

describe.each([
  ['routes', { uri: '/' }, 'rt.overview'],
  ['stream_routes', { server_port: 9100 }, 'sr.overview'],
  ['services', {}, 'svc.overview'],
] as const)('%s', (kind, rest, title) => {
  const DEAD = { nodes: { '10.0.0.1:80': 1 }, checks: { active: {} } };
  const CTX = ctxOf({ upstreams: [itemOf('u1', { name: 'pool', ...DEAD })] });
  const General = (p: TabProps) => <>{registry[kind].tabs[0]?.render(p)}</>;
  async function overview(draft: Obj) {
    const view = renderTab(kind, General, { id: 'o1', ...rest, ...draft }, () => [], { locked: true, ctx: CTX });
    const text = (await screen.findByRole('region', { name: t(title) })).textContent;
    view.unmount();
    return text;
  }
  const incomplete = (gaps: string) => t('rt.up.checksIncomplete', { gaps });

  it('names what the checks of its own upstream do not do', async () => {
    expect(await overview({ upstream: DEAD })).toContain(incomplete(t('up.hc.gap.active.both')));
    expect(await overview({ upstream: { ...DEAD, checks: { active: { healthy: {}, unhealthy: {}, concurrency: -1 } } } })).toContain(incomplete(t('up.hc.gap.active.range')));
  });

  it('says nothing of checks that run, of none, and of an upstream object’s', async () => {
    for (const draft of [{ upstream: { ...DEAD, checks: { active: { healthy: {}, unhealthy: {} } } } }, { upstream: { nodes: DEAD.nodes } }, { upstream_id: 'u1' }]) {
      expect(await overview(draft), JSON.stringify(draft)).not.toContain(t('rt.up.checksIncomplete', { gaps: '' }).split(':')[0]);
    }
  });
});
