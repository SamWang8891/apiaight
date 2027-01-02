import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { fieldErrors } from '../schema/ajv';
import { everySchema, schemaOf } from '../test/pluginFixture';
import { editableControls, renderSchemaForm } from '../test/schemaForm';
import { LockProvider, ViewMemory } from '../ui';
import { SchemaForm } from './SchemaForm';

/** Fires one change on the first control that takes it (expanding a group when nothing is open). */
function changeOneField(container: HTMLElement, emitted: () => number): boolean {
  for (let round = 0; round < 4; round++) {
    const before = emitted();
    for (const el of container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) {
      fireEvent.change(el, { target: { value: '7' } });
      if (el.classList.contains('ui-tags__input')) {
        fireEvent.keyDown(el, { key: 'Enter' });
        // A list of enum members refuses '7' and names what it takes: type the first of those.
        const allowed = /Must be one of: ([^,]+)/.exec(el.closest('.ui-field')?.textContent ?? '')?.[1];
        if (emitted() === before && allowed) {
          fireEvent.change(el, { target: { value: allowed.trim() } });
          fireEvent.keyDown(el, { key: 'Enter' });
        }
      }
      if (emitted() > before) return true;
    }
    for (const trigger of container.querySelectorAll<HTMLElement>('[role="combobox"]')) {
      fireEvent.click(trigger);
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.getAttribute('aria-selected') !== 'true');
      if (option) fireEvent.click(option);
      if (emitted() > before) return true;
      fireEvent.keyDown(document.activeElement ?? trigger, { key: 'Escape' });
    }
    const closed = container.querySelector<HTMLElement>('button[aria-expanded="false"]');
    if (!closed) return false;
    fireEvent.click(closed);
  }
  return false;
}

/** One stored configuration of ten plugins, of every kind of field. */
const SAMPLES: [string, string, Obj][] = [
  ['limit-count', 'schema', { count: 2, time_window: 60, rejected_code: 429, policy: 'redis', redis_host: '127.0.0.1', show_limit_quota_header: false }],
  ['proxy-rewrite', 'schema', { uri: '/v2/get', headers: { set: { 'X-Api-Version': 'v1' }, remove: ['X-Unused'] }, method: 'GET' }],
  ['cors', 'schema', { allow_origins: 'https://a.example', allow_methods: 'GET,POST', max_age: 3600, allow_credential: true }],
  ['ip-restriction', 'schema', { whitelist: ['127.0.0.1', '10.0.0.0/8'], message: 'Blocked' }],
  ['openid-connect', 'schema', { client_id: 'c', client_secret: 's', discovery: 'https://idp/.well-known', bearer_only: true, session: { secret: 'x'.repeat(16) } }],
  ['kafka-logger', 'schema', { brokers: [{ host: '127.0.0.1', port: 9092 }], kafka_topic: 'logs', batch_max_size: 1, log_format: { host: '$host' } }],
  ['response-rewrite', 'schema', { status_code: 200, body: '{"ok":true}', headers: { set: { 'X-A': '1' } }, vars: [['status', '==', 500]] }],
  ['traffic-split', 'schema', { rules: [{ match: [{ vars: [['arg_name', '==', 'jack']] }], weighted_upstreams: [{ upstream: { type: 'roundrobin', nodes: { '127.0.0.1:1980': 1 } }, weight: 3 }, { weight: 1 }] }] }],
  ['key-auth', 'consumer_schema', { key: 'secret-key' }],
  ['prometheus', 'metadata_schema', { disabled_labels: { http_status: ['route', 'node'] } }],
];

describe('SchemaForm: every plugin schema in the fixture', () => {
  const all = everySchema().map((s) => [s.label, s.schema] as const);

  it.each(all)('%s renders with {} (Review Focus 2a)', (_label, schema) => {
    const form = renderSchemaForm(schema, {});
    expect(form.container.querySelector('.sf')).not.toBeNull();
    expect(form.changes).not.toHaveBeenCalled();
  });

  it.each(all)('%s keeps a key it does not know through a field change (Review Focus 2b)', (_label, schema) => {
    const unknown = { a: [1] };
    const form = renderSchemaForm(schema, { __unknown: unknown });
    expect(screen.getByText(/1 field not in the schema: __unknown/)).toBeInTheDocument();
    expect(changeOneField(form.container, () => form.changes.mock.calls.length), 'some field took a change').toBe(true);
    const last = form.value() as Obj;
    expect(last.__unknown).toEqual({ a: [1] });
    expect(Object.keys(last).length).toBeGreaterThan(1);
  });
});

describe('SchemaForm: real plugins', () => {
  it('limit-count: policy is a select of local, redis, redis-cluster; count is an integer field marked required', async () => {
    const form = renderSchemaForm(schemaOf('limit-count'), {});
    await form.user.click(screen.getByRole('combobox', { name: 'policy' }));
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['local', 'redis', 'redis-cluster']));
    await form.user.keyboard('{Escape}');
    const count = screen.getByRole('textbox', { name: 'count (required)' });
    expect(screen.getByRole('textbox', { name: 'time_window (required)' })).toBeInTheDocument();
    await form.user.type(count, '10');
    expect(form.value()).toEqual({ count: 10 });
    // A variable is text: count also takes a string.
    await form.user.clear(count);
    await form.user.type(count, '$http_quota');
    expect(form.value()).toEqual({ count: '$http_quota' });
  });

  // Task 16b item 26: "1." is on the way to "1.5"; the box keeps what was typed.
  it('a number-or-text field takes a decimal typed character by character; locked, it shows the value', async () => {
    const schema: Obj = { type: 'object', properties: { rate: { type: ['number', 'string'] } } };
    const form = renderSchemaForm(schema, {});
    const rate = screen.getByRole('textbox', { name: 'rate' });
    await form.user.type(rate, '1.5');
    expect(rate).toHaveValue('1.5');
    expect(form.value()).toEqual({ rate: 1.5 });
    await form.user.clear(rate);
    await form.user.type(rate, '2.0');
    expect(rate).toHaveValue('2.0');
    expect(form.value()).toEqual({ rate: '2.0' });
    await form.user.type(rate, '5');
    expect(form.value()).toEqual({ rate: 2.05 });
    form.update({ locked: true });
    expect(screen.getByText('2.05')).toBeInTheDocument();
  });

  it('limit-count: the one-of hint names both ways; with rules, count is no longer required', () => {
    renderSchemaForm(schemaOf('limit-count'), { rules: [{ count: 1, time_window: 1, key: 'k' }] });
    expect(screen.getByText('Set one of: count + time_window or rules')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'count' })).toBeInTheDocument();
  });

  it('limit-count: choosing the redis policy brings in its fields, redis_host required', async () => {
    const form = renderSchemaForm(schemaOf('limit-count'), { count: 1, time_window: 60 });
    expect(screen.queryByRole('textbox', { name: /^redis_host/ })).toBeNull();
    await form.user.click(screen.getByRole('combobox', { name: 'policy' }));
    await form.user.click(screen.getByRole('option', { name: 'redis' }));
    expect(screen.getByText('When policy is redis')).toBeInTheDocument();
    const host = screen.getByRole('textbox', { name: 'redis_host (required)' });
    await form.user.type(host, '127.0.0.1');
    expect(form.value()).toEqual({ count: 1, time_window: 60, policy: 'redis', redis_host: '127.0.0.1' });
    expect(screen.getByLabelText(/^redis_password/)).toHaveAttribute('type', 'password');
  });

  it('proxy-rewrite: headers is a field of its own, so the plugin is a form, not JSON', async () => {
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), {});
    expect(screen.getByRole('textbox', { name: 'uri' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/as JSON$/)).toBeNull();
    const headers = screen.getByRole('combobox', { name: 'headers' });
    expect(headers).toHaveTextContent('add, remove, set');
    // The documented example: set X-Api-Version, remove X-Unused.
    const set = screen.getByRole('group', { name: 'set' });
    await form.user.type(within(set).getByRole('textbox', { name: 'Key 1' }), 'X-Api-Version');
    await form.user.type(within(set).getByRole('textbox', { name: 'Value 1' }), 'v1');
    const remove = screen.getByRole('textbox', { name: 'remove' });
    await form.user.type(remove, 'X-Unused{Enter}');
    expect(form.value()).toEqual({ headers: { set: { 'X-Api-Version': 'v1' }, remove: ['X-Unused'] } });
  });

  it('proxy-rewrite: a plain map of headers shows as the map form, numbers kept as numbers', async () => {
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), { headers: { 'X-A': 'a', 'X-N': 5 } });
    expect(screen.getByRole('combobox', { name: 'headers' })).toHaveTextContent('Key → value map');
    const second = screen.getByRole('textbox', { name: 'Value 1' });
    await form.user.type(second, '!');
    expect(form.value()).toEqual({ headers: { 'X-A': 'a!', 'X-N': 5 } });
  });

  it('key-auth consumer schema: key is a secret field', () => {
    renderSchemaForm(schemaOf('key-auth', 'consumer_schema'), {});
    const key = screen.getByLabelText(/^key\b/);
    expect(key).toHaveAttribute('type', 'password');
    expect(key).toBeRequired();
  });

  it('jwt-auth consumer schema: an RS256 algorithm brings in a required public_key', async () => {
    const form = renderSchemaForm(schemaOf('jwt-auth', 'consumer_schema'), { key: 'k' });
    expect(screen.queryByLabelText(/^public_key/)).toBeNull();
    await form.user.click(screen.getByRole('combobox', { name: 'algorithm' }));
    await form.user.click(screen.getByRole('option', { name: 'RS256' }));
    expect(screen.getByLabelText(/^public_key/)).toBeRequired();
  });
});

describe('SchemaForm: values', () => {
  it('a required field does not claim a default APISIX never fills in: it says what is usual', () => {
    renderSchemaForm(schemaOf('jwe-decrypt'), {});
    const header = screen.getByRole('textbox', { name: /^header/ });
    expect(header).toHaveAttribute('placeholder', t('sf.usual', { value: 'Authorization' }));
    expect(screen.queryByPlaceholderText(/^default: Authorization/)).toBeNull();
  });

  it('writes no defaults: a form with defaults emits nothing until edited; clearing a field deletes its key', async () => {
    const form = renderSchemaForm(schemaOf('limit-count'), { count: 2, time_window: 60 });
    expect(form.changes).not.toHaveBeenCalled();
    const code = screen.getByRole('spinbutton', { name: 'rejected_code' });
    expect(code).toHaveAttribute('placeholder', 'default: 503');
    await form.user.type(code, '429');
    expect(form.value()).toEqual({ count: 2, time_window: 60, rejected_code: 429 });
    await form.user.clear(code);
    expect(form.value()).toEqual({ count: 2, time_window: 60 });
    const group = screen.getByRole('textbox', { name: 'group' });
    await form.user.type(group, 'g');
    await form.user.clear(group);
    expect(form.value()).toEqual({ count: 2, time_window: 60 });
  });

  it('locked, a field shows its description and, when unset, its default: no entry hints (known item 24)', () => {
    const schema: Obj = {
      type: 'object',
      properties: {
        uri: { type: 'string', description: 'Where the vault listens', pattern: '^https?://' },
        timeout: { type: 'integer', minimum: 1, maximum: 60, default: 5 },
        retries: { type: 'integer', minimum: 1 },
      },
    };
    const edit = renderSchemaForm(schema, { uri: 'https://vault:8200', retries: 2 });
    expect(screen.getByText(t('sf.pattern', { pattern: '^https?://' }))).toBeInTheDocument();
    expect(screen.getByText(t('sf.range', { min: 1, max: 60 }))).toBeInTheDocument();
    expect(screen.getByText(t('sf.min', { min: 1 }))).toBeInTheDocument();
    edit.update({ locked: true });
    expect(screen.getByText('Where the vault listens')).toBeInTheDocument();
    expect(screen.queryByText(t('sf.pattern', { pattern: '^https?://' }))).not.toBeInTheDocument();
    expect(screen.queryByText(t('sf.min', { min: 1 }))).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(t('sf.range', { min: 1, max: 60 })))).not.toBeInTheDocument();
    expect(screen.getByText(t('sf.default', { value: '5' }))).toBeInTheDocument();
  });

  // An empty group can be the setting itself: kafka-logger turns TLS on by `if conf.tls` (kafka-logger.lua
  // 285), and a health check probes nothing while its `healthy` is absent (resty/healthcheck.lua 1510).
  describe('a group of fields', () => {
    it("in a map's row is titled with its key", () => {
      const schema: Obj = { type: 'object', properties: { hosts: { type: 'object', additionalProperties: { type: 'object', properties: { port: { type: 'integer' } } } } } };
      renderSchemaForm(schema, { hosts: { 'a.test': { port: 1 } } });
      expect(screen.getByRole('button', { name: `${t('sf.map.valueOf', { key: 'a.test' })} (${t('ui.required')})` })).toHaveAttribute('aria-expanded', 'true');
    });

    const schema: Obj = {
      type: 'object',
      required: ['must'],
      properties: {
        redis: { type: 'object', properties: { host: { type: 'string' }, tls: { type: 'object', properties: { sni: { type: 'string' } } } } },
        must: { type: 'object', properties: { port: { type: 'string' } } },
      },
    };
    const toggle = (name: RegExp) => screen.getByRole('button', { name, expanded: false });
    const field = (name: string) => screen.getByRole('textbox', { name });

    it('that was there stays, empty, when its last field is cleared, and says what that means', async () => {
      const form = renderSchemaForm(schema, { redis: { host: 'r' }, must: { port: '1' } });
      await form.user.clear(field('host'));
      await form.user.clear(field('port'));
      expect(form.value()).toEqual({ redis: {}, must: {} });
      expect(screen.getAllByText(t('sf.group.empty'))).toHaveLength(2);
    });

    it('that only typing brought in goes again, with the one around it', async () => {
      const form = renderSchemaForm(schema, { must: { port: '1' } });
      await form.user.click(toggle(/^redis/));
      await form.user.click(toggle(/^tls/));
      await form.user.type(field('sni'), 'a');
      expect(form.value()).toEqual({ must: { port: '1' }, redis: { tls: { sni: 'a' } } });
      await form.user.clear(field('sni'));
      expect(form.value()).toEqual({ must: { port: '1' } });
      // In one that was there, only what was typed goes.
      form.unmount();
      const there = renderSchemaForm(schema, { redis: {}, must: { port: '1' } });
      await there.user.click(toggle(/^redis/));
      await there.user.type(field('host'), 'h');
      await there.user.clear(field('host'));
      expect(there.value()).toEqual({ redis: {}, must: { port: '1' } });
    });

    it('that only typing brought in goes again also after a tab switch, which mounts the form anew', async () => {
      const row = { type: 'object', properties: { rows: { type: 'array', items: schema } } };
      const control: { mount?: (n: number) => void } = {};
      let value: unknown;
      function Page({ of, initial }: { of: Obj; initial: Obj }) {
        const [now, setNow] = useState<unknown>(initial);
        const [mount, setMount] = useState(0);
        useEffect(() => {
          control.mount = setMount;
        }, []);
        value = now;
        return (
          <ViewMemory>
            <LockProvider locked={false} session={1}>
              <SchemaForm key={mount} schema={of} value={now} onChange={setNow} idPrefix="t" />
            </LockProvider>
          </ViewMemory>
        );
      }
      const user = userEvent.setup();
      const page = render(<Page of={schema} initial={{ must: { port: '1' } }} />);
      await user.click(toggle(/^redis/));
      await user.type(field('host'), 'h');
      act(() => control.mount?.(1));
      await user.clear(field('host'));
      expect(value).toEqual({ must: { port: '1' } });
      page.unmount();
      // In a list a place is not one item for good: what is there after a switch was there.
      render(<Page of={row} initial={{ rows: [{ must: { port: '1' } }] }} />);
      await user.click(toggle(/^redis/));
      await user.type(field('host'), 'h');
      act(() => control.mount?.(1));
      await user.clear(field('host'));
      expect(value).toEqual({ rows: [{ must: { port: '1' }, redis: {} }] });
    });

    it('once saved, was there', async () => {
      const form = renderSchemaForm(schema, { must: { port: '1' } });
      await form.user.click(toggle(/^redis/));
      await form.user.type(field('host'), 'h');
      form.update({ locked: true });
      form.update({ locked: false });
      await form.user.clear(field('host'));
      expect(form.value()).toEqual({ must: { port: '1' }, redis: {} });
    });

    it('that is optional and there can be removed, with all it holds; focus stays on it', async () => {
      const form = renderSchemaForm(schema, { redis: { host: 'r', tls: {} }, must: { port: '1' } });
      expect(screen.queryByRole('button', { name: t('sf.group.remove', { key: 'must' }) })).toBeNull();
      await form.user.click(screen.getByRole('button', { name: t('sf.group.remove', { key: 'redis' }) }));
      expect(form.value()).toEqual({ must: { port: '1' } });
      expect(screen.queryByRole('textbox', { name: 'host' })).toBeNull();
      expect(toggle(/^redis/)).toHaveFocus();
      expect(screen.queryByRole('button', { name: t('sf.group.remove', { key: 'redis' }) })).toBeNull();
    });

    it('removed, no longer holds what was typed in it', async () => {
      const numbers: Obj = { type: 'object', properties: { redis: { type: 'object', properties: { port: { type: 'integer' } } } } };
      const form = renderSchemaForm(numbers, { redis: { port: 1 } });
      await form.user.type(screen.getByRole('spinbutton', { name: 'port' }), '-');
      expect(form.held()).toHaveLength(1);
      await form.user.click(screen.getByRole('button', { name: t('sf.group.remove', { key: 'redis' }) }));
      expect(form.held()).toEqual([]);
      expect(form.value()).toEqual({});
    });

    it('locked, one that is there and empty is told from none (kafka-logger tls: {} means TLS)', () => {
      const conf = { brokers: [{ host: 'k', port: 9093 }], kafka_topic: 't' };
      const on = renderSchemaForm(schemaOf('kafka-logger'), { ...conf, tls: {} }, { locked: true });
      expect(toggle(/^tls/).closest('.sf-group')).toHaveTextContent(t('sf.group.empty'));
      expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
      on.unmount();
      renderSchemaForm(schemaOf('kafka-logger'), conf, { locked: true });
      expect(toggle(/^tls/).closest('.sf-group')).not.toHaveTextContent(t('sf.group.empty'));
    });

    it('a default given back keeps the group: TLS stays on, a health check goes on probing', async () => {
      const kafka = renderSchemaForm(schemaOf('kafka-logger'), { brokers: [{ host: 'k', port: 9093 }], kafka_topic: 't', tls: { verify: true } });
      await kafka.user.click(screen.getByRole('button', { name: 'Reset to default' }));
      expect(kafka.value()).toMatchObject({ tls: {} });
      kafka.unmount();
      const checks = { active: { http_path: '/h', healthy: { interval: 2 } } };
      const split = renderSchemaForm(schemaOf('traffic-split'), { rules: [{ weighted_upstreams: [{ upstream: { type: 'roundrobin', nodes: { '127.0.0.1:1': 1 }, checks } }] }] });
      await split.user.clear(screen.getByRole('spinbutton', { name: 'interval' }));
      expect(JSON.stringify(split.value())).toContain('"active":{"http_path":"/h","healthy":{}}');
    });

    it('as one of several forms: the same, and the picker clears it', async () => {
      const tls: Obj = { type: 'object', properties: { tls: { oneOf: [{ type: 'object', properties: { sni: { type: 'string' }, depth: { type: 'integer' } } }, { type: 'boolean' }] } } };
      const form = renderSchemaForm(tls, { tls: { sni: 'a' } });
      await form.user.clear(field('sni'));
      expect(form.value()).toEqual({ tls: {} });
      expect(screen.getByText(t('sf.group.empty'))).toBeInTheDocument();
      // Removed: with what a field held, and without a way to remove what is not there.
      await form.user.type(screen.getByRole('spinbutton', { name: 'depth' }), '-');
      expect(form.held()).toHaveLength(1);
      await form.user.click(screen.getByRole('button', { name: t('ui.select.clear') }));
      expect(form.value()).toEqual({});
      expect(form.held()).toEqual([]);
      expect(screen.getByRole('combobox', { name: /^tls/ })).toHaveFocus();
      expect(screen.queryByText(t('sf.group.empty'))).toBeNull();
      expect(screen.queryByRole('button', { name: t('ui.select.clear') })).toBeNull();
      // One that typing brought in goes again.
      await form.user.type(field('sni'), 'b');
      expect(form.value()).toEqual({ tls: { sni: 'b' } });
      await form.user.clear(field('sni'));
      expect(form.value()).toEqual({});
    });

    it('of a list row, or one the schema requires, has no Remove of its own', () => {
      renderSchemaForm({ type: 'object', properties: { nodes: { type: 'array', items: { type: 'object', properties: { host: { type: 'string' } } } }, must: schema }, required: ['must'] }, { nodes: [{}], must: { must: {} } });
      expect(screen.queryByRole('button', { name: t('sf.group.remove', { key: 'must' }) })).toBeNull();
      expect(screen.getAllByRole('button', { name: /^Remove/ }).map((b) => b.getAttribute('aria-label'))).toEqual([t('sf.list.remove', { n: 1 })]);
    });

    it('is no region of the page: each item of a list has one of the same name', () => {
      renderSchemaForm(schemaOf('kafka-logger'), { kafka_topic: 't', brokers: [1, 2].map((port) => ({ host: 'k', port, sasl_config: { user: 'u', password: 'p' } })) });
      expect(screen.getAllByRole('group', { name: 'sasl_config' })).toHaveLength(2);
      expect(screen.queryAllByRole('region')).toEqual([]);
    });

    it('with a required field unset is not said to have defaults', () => {
      renderSchemaForm({ type: 'object', properties: { sasl: { type: 'object', required: ['user'], properties: { user: { type: 'string' } } } } }, { sasl: {} });
      expect(toggle(/^sasl/).closest('.sf-group')).not.toHaveTextContent(t('sf.group.empty'));
    });
  });

  it('booleans are tri-state: unset emits nothing, On true, Off false, Reset removes the key', async () => {
    const schema: Obj = { type: 'object', properties: { flag: { type: 'boolean', default: false } } };
    const form = renderSchemaForm(schema, {});
    const select = screen.getByRole('combobox', { name: 'flag' });
    expect(select).toHaveTextContent('Default (Off)');
    expect(form.changes).not.toHaveBeenCalled();
    await form.user.click(select);
    await form.user.click(screen.getByRole('option', { name: 'On' }));
    expect(form.value()).toEqual({ flag: true });
    await form.user.click(screen.getByRole('switch', { name: 'flag' }));
    expect(form.value()).toEqual({ flag: false });
    await form.user.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(form.value()).toEqual({});
    await form.user.click(screen.getByRole('combobox', { name: 'flag' }));
    await form.user.click(screen.getByRole('option', { name: 'Off' }));
    expect(form.value()).toEqual({ flag: false });
  });

  it('a ["string","integer"] property round-trips "5m" as a string and 30 as a number', async () => {
    const schema: Obj = { type: 'object', properties: { ttl: { type: ['string', 'integer'] } } };
    const form = renderSchemaForm(schema, { ttl: 30 });
    const ttl = screen.getByRole('textbox', { name: 'ttl' });
    expect(ttl).toHaveValue('30');
    await form.user.clear(ttl);
    await form.user.type(ttl, '5m');
    expect(form.value()).toEqual({ ttl: '5m' });
    await form.user.clear(ttl);
    await form.user.type(ttl, '30');
    expect(form.value()).toEqual({ ttl: 30 });
  });

  describe('variants', () => {
    const schema: Obj = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        target: {
          oneOf: [
            { type: 'object', title: 'Upstream', properties: { kind: { const: 'upstream' }, host: { type: 'string' }, timeout: { type: 'integer' } } },
            { type: 'object', title: 'Service', properties: { kind: { const: 'service' }, service_id: { type: 'string' }, timeout: { type: 'integer' } } },
          ],
        },
      },
    };

    it('switching keeps the keys both options have and drops the rest', async () => {
      const form = renderSchemaForm(schema, { target: { kind: 'upstream', host: 'h', timeout: 5 } });
      const picker = screen.getByRole('combobox', { name: 'target' });
      expect(picker).toHaveTextContent('Upstream');
      await form.user.click(picker);
      await form.user.click(screen.getByRole('option', { name: 'Service' }));
      expect(form.value()).toEqual({ target: { timeout: 5, kind: 'service' } });
      expect(screen.getByRole('textbox', { name: 'service_id' })).toBeInTheDocument();
    });

    /** Picks a form (the picker is the first of that name: a form that is one text has a select of its own). */
    const pick = async (form: { user: UserEvent }, name: string | RegExp, option: string) => {
      await form.user.click(screen.getAllByRole('combobox', { name })[0]!);
      await form.user.click(screen.getByRole('option', { name: option }));
    };

    it('removing the last entry of a form keeps that form: proxy-rewrite headers as a plain map', async () => {
      const form = renderSchemaForm(schemaOf('proxy-rewrite'), { headers: { 'X-A': 'a' } });
      expect(screen.getByRole('combobox', { name: 'headers' })).toHaveTextContent(t('sf.variant.map'));
      await form.user.click(screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) }));
      expect(form.value()).toEqual({});
      expect(screen.getByRole('combobox', { name: 'headers' })).toHaveTextContent(t('sf.variant.map'));
      // The next session starts from the value again.
      form.update({ locked: true });
      form.update({ locked: false });
      expect(screen.getByRole('combobox', { name: 'headers' })).toHaveTextContent('add, remove, set');
    });

    it('switching back brings back what the form held, with the keys both have as they are now', async () => {
      const upstream = { kind: 'upstream', host: 'h', timeout: 5 };
      const form = renderSchemaForm(schema, { target: upstream });
      await pick(form, 'target', 'Service');
      await pick(form, 'target', 'Upstream');
      expect(JSON.stringify(form.value())).toBe(JSON.stringify({ target: upstream }));
      await pick(form, 'target', 'Service');
      await form.user.type(screen.getByRole('textbox', { name: 'service_id' }), 's');
      await form.user.clear(screen.getByRole('spinbutton', { name: 'timeout' }));
      await pick(form, 'target', 'Upstream');
      expect(form.value()).toEqual({ target: { kind: 'upstream', host: 'h' } });
      await pick(form, 'target', 'Service');
      expect(form.value()).toEqual({ target: { kind: 'service', service_id: 's' } });
    });

    it('one wrong pick costs no header rule: a map, a text and a list come back too', async () => {
      const headers = { 'X-A': 'a', 'X-B': '2' };
      const form = renderSchemaForm(schemaOf('proxy-rewrite'), { headers });
      await pick(form, 'headers', 'add, remove, set');
      expect(form.value()).toEqual({});
      await pick(form, 'headers', t('sf.variant.map'));
      expect(form.value()).toEqual({ headers });
      form.unmount();
      const gzip = renderSchemaForm(schemaOf('gzip'), { types: ['text/css'] });
      await pick(gzip, 'types', '*');
      await pick(gzip, 'types', t('sf.type.array'));
      expect(gzip.value()).toEqual({ types: ['text/css'] });
    });

    it('what a switch dropped is forgotten once editing ends, or the value is cleared', async () => {
      const optional = renderSchemaForm(schema, { target: { kind: 'upstream', host: 'h' } });
      await pick(optional, 'target', 'Service');
      optional.update({ locked: true });
      optional.update({ locked: false });
      await pick(optional, 'target', 'Upstream');
      expect(optional.value()).toEqual({ target: { kind: 'upstream' } });
      await optional.user.type(screen.getByRole('textbox', { name: 'host' }), 'x');
      await pick(optional, 'target', 'Service');
      // The picker's, then the one of the field `kind`.
      await optional.user.click(screen.getAllByRole('button', { name: t('ui.select.clear') })[0]!);
      expect(optional.value()).toEqual({});
      await pick(optional, 'target', 'Upstream');
      expect(optional.value()).toEqual({ target: { kind: 'upstream' } });
    });

    it('an empty form other than the first still says that something is missing', async () => {
      const shaped: Obj = {
        type: 'object',
        required: ['target'],
        properties: {
          target: {
            oneOf: [
              { type: 'object', title: 'Host', properties: { host: { type: 'string' } }, required: ['host'] },
              { type: 'object', title: 'Service', properties: { service_id: { type: 'string' } }, required: ['service_id'] },
            ],
          },
        },
      };
      const form = renderSchemaForm(shaped, { target: { service_id: 's' } });
      await form.user.clear(screen.getByRole('textbox', { name: /^service_id/ }));
      expect(form.value()).toEqual({ target: {} });
      expect(screen.getByRole('textbox', { name: /^service_id/ })).toBeInTheDocument();
      form.update({ errors: fieldErrors(shaped, form.value(), { luaTables: true }) ?? [] });
      expect(screen.getByRole('combobox', { name: /^target/ })).toHaveAccessibleDescription(t('schema.required'));
    });

    // No 3.20 schema has such a field; a custom plugin's may.
    it('a form told apart by a fixed key writes that key with its first field, and goes with the last', async () => {
      const option = (type: string, key: string) => ({ type: 'object', properties: { type: { const: type }, [key]: { type: 'string' } }, required: ['type', key] });
      const auth: Obj = { type: 'object', properties: { auth: { oneOf: [option('basic', 'user'), option('bearer', 'jwt')] } } };
      const form = renderSchemaForm(auth, {});
      const user = screen.getByRole('textbox', { name: /^user/ });
      await form.user.type(user, 'ab');
      expect(user).toHaveValue('ab');
      expect(form.value()).toEqual({ auth: { type: 'basic', user: 'ab' } });
      await form.user.clear(user);
      expect(form.value()).toEqual({});
      // The key itself set by hand is a choice, not nothing.
      await pick(form, /^type/, 'basic');
      expect(form.value()).toEqual({ auth: { type: 'basic' } });
      // One that was there stays what it was.
      form.unmount();
      const stored = renderSchemaForm(auth, { auth: { type: 'bearer', jwt: 'x' } });
      await stored.user.clear(screen.getByRole('textbox', { name: /^jwt/ }));
      expect(stored.value()).toEqual({ auth: { type: 'bearer' } });
    });

    it('a value that matches no option is shown as JSON and emitted unchanged', async () => {
      const odd = { kind: 'other', x: [1, 2] };
      const form = renderSchemaForm(schema, { target: odd });
      expect(screen.queryByRole('combobox', { name: 'target' })).toBeNull();
      expect(await screen.findByLabelText('target as JSON')).toBeInTheDocument();
      expect(screen.getByText(/doesn't match any of the forms/)).toBeInTheDocument();
      await form.user.type(screen.getByRole('textbox', { name: 'name' }), 'n');
      expect(form.value()).toEqual({ target: odd, name: 'n' });
      expect((form.value() as Obj).target).toBe(odd);
    });
  });

  it.each<[string, Obj, Obj, string[]]>([
    ['data-mask', { request: [{ type: 'body', name: 'a', action: 'regex' }] }, { request: [{ type: 'query', name: 'a', action: 'remove' }] }, ['body_format', 'regex', 'value']],
    ['openid-connect', { session: { secret: 's', storage: 'redis' } }, { session: { secret: 's', storage: 'cookie' } }, ['redis']],
    ['ai-cache', { layers: ['semantic'] }, { layers: ['exact'] }, ['semantic']],
  ])('%s: a field that a condition requires, and does not declare itself, is marked as required while it holds', (plugin, holds, not, keys) => {
    const marked = (value: Obj) => {
      const form = renderSchemaForm(schemaOf(plugin), value);
      const found = keys.filter((key) => [...form.container.querySelectorAll('label, .sf-group__toggle, .sf-list__label')].some((el) => el.textContent?.startsWith(`${key} `) && el.textContent.includes(t('ui.required'))));
      form.unmount();
      return found;
    };
    expect(marked(holds)).toEqual(keys);
    expect(marked(not)).toEqual([]);
  });

  // Elsewhere an emptied box deletes its key, which for a required one reads "Required".
  describe('a required text that may be empty, as empty text does something of its own there', () => {
    it.each<[string, string, Obj, string]>([
      ['response-rewrite deletes what the regex matches', 'response-rewrite', { filters: [{ regex: 'secret', replace: 'x' }] }, 'replace'],
      ['data-mask deletes what the regex matches', 'data-mask', { request: [{ type: 'header', name: 'a', action: 'regex', regex: '.+', value: 'x' }] }, 'value'],
      ['data-mask blanks the value', 'data-mask', { request: [{ type: 'header', name: 'a', action: 'replace', value: 'x' }] }, 'value'],
      ['an external plugin that takes no configuration', 'ext-plugin-pre-req', { conf: [{ name: 'p', value: 'x' }] }, 'value'],
    ])('%s: a box emptied, or left empty, is empty text', async (_, plugin, full, key) => {
      const [list, items] = Object.entries(full)[0] as [string, Obj[]];
      const item = (value: unknown) => ({ [list]: [{ ...items[0], [key]: value }] });
      const box = () => screen.getByRole('textbox', { name: new RegExp(`^${key}`) });
      const form = renderSchemaForm(schemaOf(plugin), full);
      await form.user.clear(box());
      expect(form.value()).toEqual(item(''));
      expect(fieldErrors(schemaOf(plugin), form.value(), { luaTables: true })).toEqual([]);
      form.unmount();
      const fresh = renderSchemaForm(schemaOf(plugin), item(undefined));
      await fresh.user.click(box());
      await fresh.user.tab();
      expect(fresh.value()).toEqual(item(''));
    });

    it('not where the same field may be left out, nor in any other field', async () => {
      const removed = { type: 'header', name: 'a', action: 'remove' };
      const form = renderSchemaForm(schemaOf('data-mask'), { request: [{ ...removed, value: 'x' }] });
      await form.user.clear(screen.getByRole('textbox', { name: 'value' }));
      expect(form.value()).toEqual({ request: [removed] });
      await form.user.clear(screen.getByRole('textbox', { name: /^name/ }));
      await form.user.tab();
      expect(form.value()).toEqual({ request: [{ type: 'header', action: 'remove' }] });
    });
  });

  // No 3.20 schema has a condition on such a field; a custom plugin's may.
  it.each<[string, Obj, unknown]>([
    ['a group', { type: 'object', properties: { verify: { type: 'boolean' } } }, { verify: true }],
    ['a list', { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } } } }, [{ a: '1' }]],
    ['a map', { type: 'object', additionalProperties: { type: 'string' } }, { a: '1' }],
  ])('a condition on %s shows the fields it brings in, right after it', (_, on, value) => {
    const schema: Obj = { type: 'object', properties: { on, other: { type: 'object', properties: {} } }, dependencies: { on: { properties: { sni: { type: 'string' } }, required: ['sni'] } } };
    const form = renderSchemaForm(schema, { on: value });
    const block = screen.getByRole('group', { name: t('sf.whenSet', { key: 'on' }) });
    expect(within(block).getByRole('textbox', { name: /^sni/ })).toBeInTheDocument();
    expect(block.previousElementSibling).toHaveTextContent(/^on/);
    form.unmount();
    renderSchemaForm(schema, {});
    expect(screen.queryByRole('textbox', { name: /^sni/ })).toBeNull();
  });

  describe('arrays of objects', () => {
    const item = { type: 'object', properties: { host: { type: 'string' }, port: { type: 'integer' } } };
    const schema: Obj = {
      type: 'object',
      required: ['kept'],
      properties: { nodes: { type: 'array', items: item }, kept: { type: 'array', items: item } },
    };
    const list = (name: string) => within(screen.getByRole('group', { name: new RegExp(`^${name}\\b`) }));

    it('adds, moves up and down, and removes items', async () => {
      const form = renderSchemaForm(schema, { nodes: [{ host: 'a' }, { host: 'b' }] });
      await form.user.click(list('nodes').getByRole('button', { name: 'Add to nodes' }));
      expect(form.value()).toEqual({ nodes: [{ host: 'a' }, { host: 'b' }, {}] });
      await form.user.click(list('nodes').getByRole('button', { name: 'Move item 2 up' }));
      expect(form.value()).toEqual({ nodes: [{ host: 'b' }, { host: 'a' }, {}] });
      await form.user.click(list('nodes').getByRole('button', { name: 'Move item 1 down' }));
      expect(form.value()).toEqual({ nodes: [{ host: 'a' }, { host: 'b' }, {}] });
      await form.user.click(list('nodes').getByRole('button', { name: 'Remove item 1' }));
      expect(form.value()).toEqual({ nodes: [{ host: 'b' }, {}] });
      // Typing goes to the item it belongs to after the reorder.
      await form.user.type(list('nodes').getAllByRole('textbox', { name: 'host' })[1] as HTMLElement, 'c');
      expect(form.value()).toEqual({ nodes: [{ host: 'b' }, { host: 'c' }] });
    });

    it('removing the last item deletes the key, unless the list is required', async () => {
      const form = renderSchemaForm(schema, { nodes: [{ host: 'a' }], kept: [{ host: 'k' }] });
      await form.user.click(list('nodes').getByRole('button', { name: 'Remove item 1' }));
      await form.user.click(list('kept').getByRole('button', { name: 'Remove item 1' }));
      expect(form.value()).toEqual({ kept: [] });
    });
  });

  it('a map with non-string values round-trips: edit, rename, add, remove', async () => {
    const schema: Obj = { type: 'object', properties: { weights: { type: 'object', additionalProperties: { type: 'integer', minimum: 0 } } } };
    const form = renderSchemaForm(schema, { weights: { 'a:80': 1, 'b:80': 2 } });
    expect(form.changes).not.toHaveBeenCalled();
    const a = screen.getByRole('spinbutton', { name: 'Value of a:80' });
    await form.user.clear(a);
    await form.user.type(a, '5');
    expect(form.value()).toEqual({ weights: { 'a:80': 5, 'b:80': 2 } });
    const key = screen.getByRole('textbox', { name: 'Key of entry 2' });
    await form.user.clear(key);
    await form.user.type(key, 'c:80');
    await form.user.tab();
    expect(form.value()).toEqual({ weights: { 'a:80': 5, 'c:80': 2 } });
    await form.user.click(screen.getByRole('button', { name: 'Add entry' }));
    expect(screen.getByRole('spinbutton', { name: 'Value of entry 3' })).toBeInTheDocument();
    await form.user.type(screen.getByRole('textbox', { name: 'Key of entry 3' }), 'd:80');
    expect(form.value()).toEqual({ weights: { 'a:80': 5, 'c:80': 2 } });
    await form.user.type(screen.getByRole('spinbutton', { name: 'Value of d:80' }), '7');
    expect(form.value()).toEqual({ weights: { 'a:80': 5, 'c:80': 2, 'd:80': 7 } });
    await form.user.click(screen.getByRole('button', { name: 'Remove a:80' }));
    expect(form.value()).toEqual({ weights: { 'c:80': 2, 'd:80': 7 } });
  });

  it('an if whose pattern the browser cannot read applies neither branch: no conditional field, nothing required (fix round 1, F1)', () => {
    const schema: Obj = {
      type: 'object',
      properties: { a: { type: 'string' } },
      if: { properties: { a: { pattern: '\\Afoo\\z' } }, required: ['a'] },
      then: { properties: { c: { type: 'string' } }, required: ['c'] },
      else: { properties: { d: { type: 'string' } } },
    };
    const form = renderSchemaForm(schema, { a: 'bar' });
    expect(screen.getByRole('textbox', { name: 'a' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^c/ })).toBeNull();
    expect(screen.queryByRole('textbox', { name: /^d/ })).toBeNull();
    expect(screen.queryByText('Applies to the current settings')).toBeNull();
    form.unmount();
    // A value held in such a branch is not said to be unused: whether it is depends on what the browser can't check (fix round 2, R12.4).
    renderSchemaForm(schema, { a: 'foo', c: 'x' });
    expect(screen.queryByRole('textbox', { name: /^c/ })).toBeNull();
    expect(screen.getByText(t('sf.undecided.one', { keys: 'c' }))).toBeInTheDocument();
    expect(screen.queryByText(/not used with the current settings/)).toBeNull();
  });

  it('a tags field and a map field never hold an entry for a pattern the browser cannot read (fix round 1, R5.2)', async () => {
    const PCRE = '\\Afoo\\z';
    const schema: Obj = {
      type: 'object',
      properties: {
        tags: { type: 'array', items: { type: 'string', pattern: PCRE } },
        labels: { type: 'object', patternProperties: { [PCRE]: { type: 'string' } } },
      },
    };
    const form = renderSchemaForm(schema, {});
    await form.user.type(screen.getByRole('textbox', { name: 'tags' }), 'bar{Enter}');
    expect(form.value()).toEqual({ tags: ['bar'] });
    await form.user.type(screen.getByRole('textbox', { name: 'Key 1' }), 'bar');
    await form.user.type(screen.getByRole('textbox', { name: /^Value/ }), 'v');
    await form.user.tab();
    expect(form.held()).toEqual([]);
    expect(form.value()).toEqual({ tags: ['bar'], labels: { bar: 'v' } });
  });

  it('lists the keys it does not know in a note and keeps them through edits', async () => {
    const schema: Obj = { type: 'object', properties: { name: { type: 'string' } } };
    const form = renderSchemaForm(schema, { extra: { deep: [1] }, other: 2 });
    expect(screen.getByText('2 fields not in the schema: extra, other — edit them in JSON.')).toBeInTheDocument();
    await form.user.type(screen.getByRole('textbox', { name: 'name' }), 'x');
    expect(form.value()).toEqual({ extra: { deep: [1] }, other: 2, name: 'x' });
  });
});

describe('SchemaForm: JSON fallback, ids, secrets, hidden fields', () => {
  it('keeps text that does not parse in the JSON editor, with an error, and does not emit it', async () => {
    const schema: Obj = { type: 'object', properties: { filter: { type: 'array' }, name: { type: 'string' } } };
    const form = renderSchemaForm(schema, { filter: [['a', '==', 1]] });
    const editor = await screen.findByRole('textbox', { name: 'filter as JSON' });
    await form.user.click(editor);
    await form.user.keyboard('{Control>}a{/Control}');
    await form.user.paste('[["b", "==", 2]');
    expect(await screen.findByText(/^Not valid JSON/)).toBeInTheDocument();
    expect(form.changes).not.toHaveBeenCalled();
    await form.user.keyboard('{Control>}a{/Control}');
    await form.user.paste('[["b", "==", 2]]');
    expect(form.value()).toEqual({ filter: [['b', '==', 2]] });
    expect(screen.queryByText(/^Not valid JSON/)).toBeNull();
  });

  it('names field ids after idPrefix and the dotted path', () => {
    const schema: Obj = { type: 'object', properties: { redis: { type: 'object', properties: { host: { type: 'string' } } } } };
    renderSchemaForm(schema, { redis: { host: 'h' } }, { idPrefix: 'p1' });
    expect(screen.getByRole('textbox', { name: 'host' })).toHaveAttribute('id', 'p1-redis.host');
  });

  it('masks fields named in encryptFields, beside the schema own encrypt_fields', () => {
    renderSchemaForm(schemaOf('limit-count'), { count: 1, time_window: 1 }, { encryptFields: ['group'] });
    expect(screen.getByLabelText(/^group\b/)).toHaveAttribute('type', 'password');
  });

  it('names keys that only another setting would show, and keeps them', async () => {
    const form = renderSchemaForm(schemaOf('limit-count'), { count: 1, time_window: 1, redis_host: 'r' });
    expect(screen.getByText('1 field not used with the current settings: redis_host — kept as it is; edit it in JSON.')).toBeInTheDocument();
    await form.user.type(screen.getByRole('textbox', { name: 'group' }), 'g');
    expect(form.value()).toEqual({ count: 1, time_window: 1, redis_host: 'r', group: 'g' });
  });
});

describe('SchemaForm: secrets and stored entries (review fix round 1)', () => {
  it('redacts the secret inside a locked JSON fallback (openfunction authorization.service_token), with a reveal', async () => {
    const value = { function_uri: 'http://fn.example', authorization: { service_token: 'tok-123' } };
    const form = renderSchemaForm(schemaOf('openfunction'), value, { locked: true });
    expect(form.container.textContent).not.toContain('tok-123');
    expect(form.container.textContent).toContain('service_token');
    const reveal = screen.getByRole('button', { name: 'Show value' });
    await form.user.click(reveal);
    expect(form.container.textContent).toContain('tok-123');
    await form.user.click(screen.getByRole('button', { name: 'Hide value' }));
    expect(form.container.textContent).not.toContain('tok-123');
  });

  it('redacts, at any depth of a locked JSON fallback, encrypt paths and secret-named keys, and nothing else', () => {
    const schema: Obj = {
      type: 'object',
      properties: { blob: { type: 'object', additionalProperties: false }, rules: { type: 'array' }, client_secret: { type: 'string' } },
    };
    const value = {
      blob: { inner: 'hidden-1', other: 'shown-1' },
      rules: [{ password: 'hidden-2', name: 'shown-2' }, ['x', { api_token: 'hidden-3' }]],
      client_secret: { nested: 'hidden-4' },
    };
    const form = renderSchemaForm(schema, value, { locked: true, encryptFields: ['blob.inner'] });
    const text = form.container.textContent;
    for (const hidden of ['hidden-1', 'hidden-2', 'hidden-3', 'hidden-4']) expect(text).not.toContain(hidden);
    for (const shown of ['shown-1', 'shown-2', 'other', 'api_token']) expect(text).toContain(shown);
  });

  it('shows the JSON in clear while editing', async () => {
    renderSchemaForm(schemaOf('openfunction'), { authorization: { service_token: 'tok-123' } });
    expect((await screen.findByRole('textbox', { name: 'authorization as JSON' })).textContent).toContain('tok-123');
  });

  it('never prints a secret in a list card header, locked or not', () => {
    const schema: Obj = {
      type: 'object',
      properties: { nodes: { type: 'array', items: { type: 'object', properties: { host: { type: 'string' }, password: { type: 'string' }, apikey: { type: 'string' } } } } },
    };
    const value = { nodes: [{ host: 'h1', password: 'p1', apikey: 'k1' }] };
    for (const locked of [false, true]) {
      const form = renderSchemaForm(schema, value, { locked, encryptFields: ['nodes.apikey'] });
      const summary = form.container.querySelector('.sf-card__summary')?.textContent ?? '';
      expect(summary).toContain('host=h1');
      expect(summary).not.toContain('p1');
      expect(summary).not.toContain('k1');
      form.unmount();
    }
  });

  it('keeps a stored map entry whose key fails the pattern through an edit of another entry', async () => {
    const schema: Obj = { type: 'object', properties: { weights: { type: 'object', patternProperties: { '^[a-z0-9:]+$': { type: 'integer' } } } } };
    const form = renderSchemaForm(schema, { weights: { 'Bad Key': 1, good: 2 } });
    expect(screen.getByText(/Key "Bad Key" must match/)).toBeInTheDocument();
    const good = screen.getByRole('spinbutton', { name: 'Value of good' });
    await form.user.clear(good);
    await form.user.type(good, '5');
    expect(form.value()).toEqual({ weights: { 'Bad Key': 1, good: 5 } });
  });

  it('renaming a map key to one already stored keeps the stored entry', async () => {
    const schema: Obj = { type: 'object', properties: { weights: { type: 'object', additionalProperties: { type: 'integer' } } } };
    const form = renderSchemaForm(schema, { weights: { a: 1, b: 2 } });
    const key = screen.getByRole('textbox', { name: 'Key of entry 1' });
    await form.user.clear(key);
    await form.user.type(key, 'b');
    // Held as used twice: the row's stored entry stays in the map, in its place, until the key is good.
    expect(form.value()).toEqual({ weights: { a: 1, b: 2 } });
    await form.user.type(key, 'c');
    expect(form.value()).toEqual({ weights: { bc: 1, b: 2 } });
  });

  it('keeps each stored tag as it was, even two that read the same (1 and "1")', async () => {
    const schema: Obj = { type: 'object', properties: { ids: { type: 'array', items: { type: ['string', 'integer'] } } } };
    const form = renderSchemaForm(schema, { ids: [1, '1'] });
    await form.user.type(screen.getByRole('textbox', { name: 'ids' }), 'x{Enter}');
    expect(form.value()).toEqual({ ids: [1, '1', 'x'] });
  });
});

describe('SchemaForm: a character typed in a box and taken back', () => {
  it.each(SAMPLES)('%s (%s): leaves the value as it was, whatever the box', (plugin, kind, value) => {
    const form = renderSchemaForm(schemaOf(plugin, kind as 'schema'), value, { idPrefix: 't' });
    const boxes = [...form.container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="checkbox"]), textarea')].filter((el) => !el.closest('.cm-editor'));
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      const text = box.value;
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: `${text}Z` } });
      expect(box.isConnected, box.id).toBe(true);
      fireEvent.change(box, { target: { value: text } });
      fireEvent.blur(box);
      expect(JSON.stringify(form.value()), box.id).toBe(JSON.stringify(value));
    }
    expect(form.held()).toEqual([]);
  });
});

// An edit that takes the focused control off the page, or disables it, hands the keyboard on: otherwise
// the next Tab starts at the top of the page.
describe('SchemaForm: focus after an edit', () => {
  const filters = [{ regex: 'a', replace: 'b' }, { regex: 'c', replace: 'd' }, { regex: 'e', replace: 'f' }];
  const button = (name: string) => screen.getByRole('button', { name });
  const press = async (user: UserEvent, name: string) => {
    button(name).focus();
    await user.keyboard('{Enter}');
  };

  it('a boolean turned on: on its switch; reset: on its select', async () => {
    const form = renderSchemaForm({ type: 'object', properties: { flag: { type: 'boolean', default: false } } }, {});
    screen.getByRole('combobox', { name: 'flag' }).focus();
    await form.user.keyboard('{Enter}{ArrowDown}{Enter}');
    expect(form.value()).toEqual({ flag: true });
    expect(screen.getByRole('switch', { name: 'flag' })).toHaveFocus();
    await press(form.user, t('sf.bool.unset'));
    expect(form.value()).toEqual({});
    expect(screen.getByRole('combobox', { name: 'flag' })).toHaveFocus();
  });

  it('a list item removed: on Remove of the one after it, else on Add', async () => {
    const form = renderSchemaForm(schemaOf('response-rewrite'), { filters });
    await press(form.user, t('sf.list.remove', { n: 2 }));
    expect(form.value()).toEqual({ filters: [filters[0], filters[2]] });
    expect(button(t('sf.list.remove', { n: 2 }))).toHaveFocus();
    await form.user.keyboard('{Enter}');
    expect(button(t('sf.list.addTo', { key: 'filters' }))).toHaveFocus();
  });

  it('a list item moved: on the same arrow of that item, or on the other one at an end', async () => {
    const form = renderSchemaForm(schemaOf('response-rewrite'), { filters });
    await press(form.user, t('sf.list.down', { n: 1 }));
    expect(button(t('sf.list.down', { n: 2 }))).toHaveFocus();
    await form.user.keyboard('{Enter}');
    expect(form.value()).toEqual({ filters: [filters[1], filters[2], filters[0]] });
    expect(button(t('sf.list.up', { n: 3 }))).toHaveFocus();
    await form.user.keyboard('{Enter}{Enter}');
    expect(form.value()).toEqual({ filters });
    expect(button(t('sf.list.down', { n: 1 }))).toHaveFocus();
  });

  it('a map row removed: on Remove of the one after it, else on Add', async () => {
    const limits: Obj = { type: 'object', properties: { limits: { type: 'object', additionalProperties: { type: 'integer' } } } };
    const form = renderSchemaForm(limits, { limits: { a: 1, b: 2 } });
    await press(form.user, t('sf.map.remove', { key: 'a' }));
    expect(button(t('sf.map.remove', { key: 'b' }))).toHaveFocus();
    await form.user.keyboard('{Enter}');
    expect(form.value()).toEqual({});
    expect(button(t('sf.map.add'))).toHaveFocus();
  });

  it('a list in a list item: only its own buttons', async () => {
    const nested: Obj = { type: 'object', properties: { outer: { type: 'array', items: { type: 'object', properties: { inner: { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } } } } } } } } };
    const form = renderSchemaForm(nested, { outer: [{ inner: [{ a: '1' }, { a: '2' }] }, {}] });
    const removes = () => screen.getAllByRole('button', { name: t('sf.list.remove', { n: 1 }) });
    removes()[0]!.focus();
    await form.user.keyboard('{Enter}');
    expect(form.value()).toEqual({ outer: [{}] });
    expect(removes()[0]).toHaveFocus();
  });
});

describe('SchemaForm: errors', () => {
  const schema: Obj = {
    type: 'object',
    properties: {
      name: { type: 'string' },
      redis: { type: 'object', properties: { host: { type: 'string' }, port: { type: 'integer' } } },
      rules: { type: 'array', items: { type: 'object', properties: { match: { type: 'array' }, id: { type: 'string' } } } },
    },
  };

  it('shows an error on the field at its path', () => {
    renderSchemaForm(schema, { redis: { host: 'x' } }, { errors: [{ path: 'redis.host', message: 'bad host' }] });
    expect(screen.getByRole('textbox', { name: 'host' })).toHaveAccessibleDescription('bad host');
  });

  it('opens a collapsed group that holds an error', () => {
    const form = renderSchemaForm(schema, {});
    expect(screen.queryByRole('textbox', { name: 'host' })).toBeNull();
    act(() => form.update({ errors: [{ path: 'redis.host', message: 'needed' }] }));
    expect(screen.getByRole('textbox', { name: 'host' })).toHaveAccessibleDescription('needed');
  });

  it('shows an error on a path the form does not render on the nearest field that is rendered', () => {
    renderSchemaForm(schema, { rules: [{ match: [1, 2, 3] }] }, {
      errors: [
        { path: 'rules.0.match.2', message: 'bad match' },
        { path: 'nope.deeper', message: 'about nope' },
        { path: '', message: 'about the whole' },
      ],
    });
    const match = screen.getByText('bad match').closest('.ui-field');
    expect(match?.textContent).toContain('match');
    const root = screen.getByRole('alert');
    expect(root).toHaveTextContent('about nope');
    expect(root).toHaveTextContent('about the whole');
  });

  describe('a list, rows and a group refer to theirs, as a text field does', () => {
    const at = (path: string) => ({ errors: [{ path, message: 'is wrong' }] });

    it('a list: its group and its Add button; without an error the group refers to its help', () => {
      const conf = { brokers: [{ host: 'a', port: 9092 }], kafka_topic: 't' };
      const form = renderSchemaForm(schemaOf('kafka-logger'), conf, at('brokers'));
      const list = screen.getByRole('group', { name: /^brokers/ });
      expect(list).toHaveAccessibleDescription('is wrong');
      expect(screen.getByRole('button', { name: 'Add to brokers' })).toHaveAccessibleDescription('is wrong');
      form.unmount();

      const described: Obj = { type: 'object', properties: { rules: { type: 'array', description: 'Tried in turn.', items: { type: 'object', properties: { id: { type: 'string' } } } } } };
      renderSchemaForm(described, {});
      expect(screen.getByRole('group', { name: 'rules' })).toHaveAccessibleDescription('Tried in turn.');
      expect(screen.getByRole('button', { name: 'Add to rules' })).not.toHaveAccessibleDescription();
    });

    it('an item of a list', () => {
      renderSchemaForm(schemaOf('kafka-logger'), { brokers: [{ host: 'a', port: 1 }, { host: 'b' }], kafka_topic: 't' }, at('brokers.1'));
      expect(screen.getByRole('group', { name: 'Item 2' })).toHaveAccessibleDescription('is wrong');
      expect(screen.getByRole('group', { name: 'Item 1' })).not.toHaveAccessibleDescription();
    });

    it('a map shown as rows', () => {
      renderSchemaForm(schemaOf('proxy-rewrite'), { headers: { set: { 'X-A': ['a'] } } }, at('headers.set'));
      const rows = screen.getByRole('group', { name: /^set/ });
      expect(rows).toHaveAccessibleDescription('is wrong');
      expect(within(rows).getByRole('button', { name: t('sf.map.add') })).toHaveAccessibleDescription('is wrong');
    });

    it('a group of fields: its toggle; without an error, its help', () => {
      const described: Obj = { type: 'object', properties: { tls: { type: 'object', description: 'To the broker.', properties: { verify: { type: 'boolean' } } } } };
      const form = renderSchemaForm(described, { tls: {} }, at('tls'));
      expect(screen.getByRole('button', { name: 'tls' })).toHaveAccessibleDescription('is wrong');
      form.update({});
      expect(screen.getByRole('button', { name: 'tls' })).toHaveAccessibleDescription('To the broker.');
    });
  });

  it.each<[string, Obj, unknown]>([
    ['a map', { type: 'object', additionalProperties: { type: 'string' } }, { a: 'x' }],
    ['a map in rows', { type: 'object', additionalProperties: { type: 'integer' } }, { a: 1 }],
    ['one of several forms', { oneOf: [{ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, { type: 'object', properties: { b: { type: 'string' } }, required: ['b'] }] }, { a: 'x' }],
  ])('on an item of a list that is %s shows once', (_kind, items, item) => {
    renderSchemaForm({ type: 'object', properties: { rules: { type: 'array', items } } }, { rules: [item] }, { errors: [{ path: 'rules.0', message: 'is wrong' }] });
    expect(screen.getAllByText('is wrong')).toHaveLength(1);
  });
});

describe('SchemaForm: locked', () => {
  it.each(SAMPLES)('%s (%s) renders no control a value could be typed into', (plugin, kind, value) => {
    const form = renderSchemaForm(schemaOf(plugin, kind as 'schema'), value, { locked: true });
    expect(editableControls(form.container)).toEqual([]);
    expect(form.container.textContent).not.toBe('');
  });

  it('shows values as text and hides secrets behind a reveal', () => {
    renderSchemaForm(schemaOf('key-auth', 'consumer_schema'), { key: 'secret-key' }, { locked: true });
    expect(screen.queryByText('secret-key')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show value' })).toBeInTheDocument();
  });

  it.each([undefined, []])('a list of objects that is %j reads as empty, as any other field', (list) => {
    const schema: Obj = { type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } } } } } };
    const form = renderSchemaForm(schema, { list }, { locked: true });
    expect(screen.getByRole('group', { name: 'list' })).toHaveTextContent(`list${t('ui.empty')}`);
    form.update({ locked: false });
    expect(screen.queryByText(t('ui.empty'))).toBeNull();
  });

  it('hides Add, Remove, Move and Reset', () => {
    const schema: Obj = { type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } } } }, flag: { type: 'boolean' } } };
    renderSchemaForm(schema, { list: [{ a: 'x' }, { a: 'y' }], flag: true }, { locked: true });
    expect(screen.queryByRole('button', { name: /Add|Remove|Move|Reset/ })).toBeNull();
  });
});

describe('SchemaForm: performance', () => {
  it('mounts fewer than 400 controls for openid-connect with {} (collapsed groups are not mounted)', () => {
    const form = renderSchemaForm(schemaOf('openid-connect'), {});
    const controls = form.container.querySelectorAll('input, textarea, select, button');
    expect(controls.length).toBeGreaterThan(20);
    expect(controls.length).toBeLessThan(400);
  });
});

describe('SchemaForm: hostile schemas', () => {
  const selfish: Obj = { type: 'object', properties: {} };
  (selfish.properties as Obj).me = selfish;
  it.each<[string, unknown]>([
    ['circular $ref', { type: 'object', properties: { self: { $ref: '#' } } }],
    ['self-containing object', selfish],
    ['properties: null', { type: 'object', properties: null }],
    ['type: 5', { type: 5 }],
    ['items: []', { type: 'object', properties: { a: { type: 'array', items: [] } } }],
    ['enum: {}', { type: 'object', properties: { a: { enum: {} } } }],
  ])('%s renders without throwing', (_name, schema) => {
    expect(() => renderSchemaForm(schema as Obj, { a: 1 })).not.toThrow();
  });
});
