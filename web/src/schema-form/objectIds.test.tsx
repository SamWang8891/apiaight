// The ID of another object in a plugin's settings (grpc-transcode's proto_id, traffic-split's upstream_id):
// APISIX takes a number or text there, but its own IDs are text, and it finds no proto by a number.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { everySchema, schemaOf } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';
import { analyze, type Node } from './analyze';
import { isLimit } from './model';

/** What APISIX names an object made with POST: digits, with zeros in front. */
const POSTED = '00000000000000000045';

const split = (weighted: Obj): Obj => ({ rules: [{ weighted_upstreams: [{ weight: 1, ...weighted }] }] });
const own = { type: 'roundrobin', nodes: { '127.0.0.1:80': 1 } };

/** Each field that takes an ID: its plugin, its name, and settings that hold an ID there. */
const FIELDS: [plugin: string, field: string, settings: (id: unknown) => Obj][] = [
  ['grpc-transcode', 'proto_id', (id) => ({ proto_id: id, service: 's', method: 'm' })],
  ['traffic-split', 'upstream_id', (id) => split({ upstream_id: id })],
  ['traffic-split', 'id', (id) => split({ upstream: { ...own, id } })],
  ['traffic-split', 'client_cert_id', (id) => split({ upstream: { ...own, tls: { client_cert_id: id } } })],
];

const boxOf = (text: string) => screen.getAllByRole<HTMLInputElement>('textbox').find((b) => b.value === text)!;

/** The paths of the number-or-text fields below a node: those that hold an object's ID, limits (whole numbers with a bound: model.ts), and others. */
function numbersOrTexts(node: Node, path: string, out: Record<'ids' | 'limits' | 'others', Set<string>>): void {
  switch (node.kind) {
    case 'number':
      if (node.orText) (node.id ? out.ids : isLimit(node) ? out.limits : out.others).add(path);
      return;
    case 'object': {
      const parts = [node, ...node.conditionals.flatMap((c) => [c.then, c.else])];
      parts.forEach((part) => part?.props.forEach((p) => numbersOrTexts(p.node, `${path}.${p.key}`, out)));
      return;
    }
    case 'map':
      return numbersOrTexts(node.value, `${path}.*`, out);
    case 'array-scalar':
    case 'array-object':
      return numbersOrTexts(node.item, `${path}[]`, out);
    case 'variant':
      node.options.forEach((o) => numbersOrTexts(o.node, path, out));
  }
}

it('every field of 3.20 that takes a number or text is an ID, a limit or a header', () => {
  const out = { ids: new Set<string>(), limits: new Set<string>(), others: new Set<string>() };
  for (const { plugin, schema } of everySchema()) numbersOrTexts(analyze(schema), plugin, out);
  expect([...out.ids].sort()).toEqual([
    'grpc-transcode.proto_id',
    'traffic-split.rules[].weighted_upstreams[].upstream.id',
    'traffic-split.rules[].weighted_upstreams[].upstream.tls.client_cert_id',
    'traffic-split.rules[].weighted_upstreams[].upstream_id',
  ]);
  const limit = /^(ai-rate-limiting|graphql-limit-count|limit-conn|limit-count)\.(.+\.)?(limit|count|time_window|conn|burst)$/;
  expect(out.limits.size).toBeGreaterThan(0);
  expect([...out.limits].filter((path) => !limit.test(path))).toEqual([]);
  const headers = /^(fault-injection|mocking|proxy-rewrite|response-rewrite)\.(.+\.)?(response_)?headers\b/;
  expect([...out.others].filter((path) => !headers.test(path))).toEqual([]);
});

describe.each(FIELDS)('%s: %s', (plugin, field, settings) => {
  it.each([POSTED, '1', '007', '1e3', '12345678901234567890'])('%s is saved as the text it is', async (id) => {
    const form = renderSchemaForm(schemaOf(plugin), settings('old-1'));
    const box = boxOf('old-1');
    await form.user.clear(box);
    await form.user.type(box, id);
    await form.user.tab();
    expect(box).toHaveValue(id);
    expect(form.held()).toEqual([]);
    expect(form.value()).toEqual(settings(id));
  });

  it('a number stored there stays one until its button or an edit makes it text, and the form says what is wrong with it', async () => {
    const form = renderSchemaForm(schemaOf(plugin), settings(41), { locked: true });
    expect(screen.getByText(t('sf.id.number'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('sf.id.toText', { key: field }) })).toBeNull();
    form.update({ locked: false });
    expect(form.changes).not.toHaveBeenCalled();
    expect(boxOf('41')).toHaveAccessibleDescription(expect.stringContaining(t('sf.id.number')) as string);
    await form.user.click(screen.getByRole('button', { name: t('sf.id.toText', { key: field }) }));
    expect(form.value()).toEqual(settings('41'));
    expect(screen.queryByText(t('sf.id.number'))).toBeNull();
    expect(boxOf('41')).toHaveFocus();
  });
});

it('an edit beside an ID stored as a number leaves it as it is', async () => {
  const form = renderSchemaForm(schemaOf('grpc-transcode'), { proto_id: 41, service: 's', method: 'm' });
  await form.user.type(screen.getByRole('textbox', { name: /^service/ }), '2');
  expect(form.value()).toEqual({ proto_id: 41, service: 's2', method: 'm' });
});

it('typing in an ID stored as a number makes it text', async () => {
  const form = renderSchemaForm(schemaOf('grpc-transcode'), { proto_id: 41, service: 's', method: 'm' });
  await form.user.type(boxOf('41'), '2');
  expect(form.value()).toEqual({ proto_id: '412', service: 's', method: 'm' });
});

it("in another plugin's schema an ID is known by its name or by APISIX's pattern for IDs, in a list too", async () => {
  const id = { anyOf: [{ type: 'string', pattern: '^[a-zA-Z0-9-_.]+$' }, { type: 'integer', minimum: 1 }] };
  const schema: Obj = { type: 'object', properties: { tenant_id: { type: ['string', 'integer'] }, pool: id, backup_ids: { type: 'array', items: id } } };
  const form = renderSchemaForm(schema, {});
  await form.user.type(screen.getByRole('textbox', { name: 'tenant_id' }), '7');
  await form.user.type(screen.getByRole('textbox', { name: 'pool' }), '8');
  await form.user.type(screen.getByRole('textbox', { name: /^backup_ids/ }), `9,${POSTED},12345678901234567890{Enter}`);
  expect(form.value()).toEqual({ tenant_id: '7', pool: '8', backup_ids: ['9', POSTED, '12345678901234567890'] });
});
