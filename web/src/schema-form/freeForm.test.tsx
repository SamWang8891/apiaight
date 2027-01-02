// Objects whose schema names no field and takes values of any kind. What the key/value editor writes is
// text, so one that says it takes anything (the options ai-proxy merges into what an LLM gets, which answers
// an error to "0.7") is JSON; a bare one (log_format, a custom plugin's settings) says what it writes.
import { screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { schemaOf } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';

beforeAll(async () => {
  await import('../ui/codemirror/CodeEditorImpl');
});

const AI = { provider: 'openai', auth: { header: { Authorization: 'Bearer x' } } };
const withOptions = (options: Obj): Obj => ({ ...AI, override: { request_body: { 'openai-chat': options } } });
const box = (key: string) => screen.findByRole('textbox', { name: t('sf.json.label', { key }) });
const hint = (...keys: string[]) => t('sf.json.asText', { keys: keys.join(', ') });

describe("ai-proxy's LLM options", () => {
  it('are typed as JSON, so numbers and true are sent as such', async () => {
    const form = renderSchemaForm(schemaOf('ai-proxy'), withOptions({ user: 'u' }));
    await form.user.click(await box('openai-chat'));
    await form.user.keyboard('{Control>}a{/Control}');
    await form.user.paste('{"temperature": 0.7, "max_tokens": 200, "logprobs": true}');
    expect(form.value()).toEqual(withOptions({ temperature: 0.7, max_tokens: 200, logprobs: true }));
    expect(screen.queryByText(hint('temperature'))).toBeNull();
  });

  it.each([false, true])('stored as text (1.2.0 wrote them so), they read as text, and are named (locked: %s)', async (locked) => {
    const form = renderSchemaForm(schemaOf('ai-proxy'), withOptions({ temperature: '0.7', stop: '["\\n"]', logprobs: 'true', user: 'u-1', n: 2 }), { locked });
    if (!locked) expect((await box('openai-chat')).textContent).toContain('"temperature": "0.7"');
    else expect(document.body.textContent).toContain('"temperature": "0.7"');
    expect(screen.getByText(hint('temperature', 'stop', 'logprobs'))).toBeInTheDocument();
    expect(form.changes).not.toHaveBeenCalled();
  });

  it('the same in each instance of ai-proxy-multi', async () => {
    renderSchemaForm(schemaOf('ai-proxy-multi'), { instances: [{ name: 'a', weight: 1, ...withOptions({ temperature: '1' }) }] });
    expect((await box('openai-chat')).textContent).toContain('"temperature": "1"');
    expect(screen.getByText(hint('temperature'))).toBeInTheDocument();
  });
});

describe('an object of which the schema says nothing', () => {
  it('has keys and values, and says that the values are text', async () => {
    const form = renderSchemaForm(schemaOf('http-logger'), { uri: 'http://l', log_format: { host: '$host' } });
    const map = screen.getByRole('group', { name: 'log_format' });
    expect(map).toHaveTextContent(t('sf.map.text'));
    await form.user.type(within(map).getByRole('textbox', { name: t('ui.kv.valueN', { n: 1 }) }), '1');
    expect(form.value()).toEqual({ uri: 'http://l', log_format: { host: '$host1' } });
    form.update({ locked: true });
    expect(screen.queryByText(t('sf.map.text'))).toBeNull();
  });

  it('as the whole form of a custom plugin too', () => {
    renderSchemaForm({ type: 'object' }, { mode: 'a' });
    expect(screen.getByText(t('sf.map.text'))).toBeInTheDocument();
  });

  it('holding a number, it is JSON, which needs no such line', async () => {
    renderSchemaForm({ type: 'object' }, { mode: 1 });
    await screen.findByRole('textbox', { name: /JSON/ });
    expect(screen.queryByText(t('sf.map.text'))).toBeNull();
  });

  it('a map whose values are text by its schema does not say so', () => {
    renderSchemaForm({ type: 'object', properties: { extra: { type: 'object', additionalProperties: { type: 'string' } } } }, { extra: { a: 'b' } });
    expect(screen.queryByText(t('sf.map.text'))).toBeNull();
  });
});
