// A consumer's, credential's or group's plugin chips: what "off" and auth plugins mean there, and
// nothing definite about a plugin that can't be classified yet.
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { pluginFixture } from '../test/pluginFixture';
import { PluginChips } from './cells';
import { scopedPlugins } from './scopedPlugins';
import { servicePlugins } from './services/columns';

const off = { _meta: { disable: true } };
const myAuth = { schema: {}, type: 'auth', consumer_schema: { type: 'object' } };

describe('scopedPlugins', () => {
  it('a built-in plugin run for the whole instance has no effect here, stored off or not; a custom one reported as scope global is an ordinary one, and off', () => {
    const all = { ...pluginFixture().http, 'my-global': { schema: {}, scope: 'global' } };
    const value = { plugins: { 'my-global': { ...off }, inspect: { ...off } } };
    const expected = [{ name: 'inspect', noEffect: true }, { name: 'my-global', disabled: true }];
    expect(scopedPlugins(value, 'consumer', all)).toEqual(expected);
    expect(scopedPlugins(value, 'consumer_group', all)).toEqual(expected);
    expect(servicePlugins(value)).toEqual(expected);
  });

  it("a credential's built-in auth plugin needs no lookup; a custom one is an auth plugin APISIX may not know: nothing definite before the list loads, \"not used\" if it doesn't know it (consumer.lua 166–167)", () => {
    const value = { plugins: { 'my-auth': { token: 't', ...off } } };
    expect(scopedPlugins({ plugins: { 'key-auth': { key: 'k', ...off } } }, 'credential')).toEqual([{ name: 'key-auth', stillSignsIn: true }]);
    expect(scopedPlugins(value, 'credential')).toEqual([{ name: 'my-auth', disabled: true, unclassified: true }]);
    expect(scopedPlugins(value, 'credential', pluginFixture().http)).toEqual([{ name: 'my-auth', notUsed: true }]);
    expect(scopedPlugins(value, 'credential', { ...pluginFixture().http, 'my-auth': myAuth })).toEqual([{ name: 'my-auth', offIgnored: true }]);
  });

  it('multi-auth on a consumer or credential has no effect, on or off, and the chip says why', () => {
    for (const conf of [{}, off]) {
      for (const owner of ['consumer', 'credential'] as const) expect(scopedPlugins({ plugins: { 'multi-auth': conf } }, owner)).toEqual([{ name: 'multi-auth', noEffect: true }]);
    }
    const { container } = render(<PluginChips plugins={[{ name: 'multi-auth', noEffect: true }]} />);
    const chip = container.querySelector('.cell-plugin');
    expect(chip).toHaveTextContent(t('cell.plugin.noEffect'));
    expect(chip).toHaveAttribute('title', `multi-auth: ${t('pl.card.signIn.multiAuthNote', { name: 'multi-auth' })}`);
  });

  it('jwe-decrypt stored off with its key and secret is still used; without the secret it decrypts nothing ("off")', () => {
    expect(scopedPlugins({ plugins: { 'jwe-decrypt': { key: 'k', secret: 's'.repeat(32), ...off } } }, 'credential')).toEqual([{ name: 'jwe-decrypt', stillSignsIn: true }]);
    expect(scopedPlugins({ plugins: { 'jwe-decrypt': { key: 'k', ...off } } }, 'credential')).toEqual([{ name: 'jwe-decrypt', disabled: true }]);
    const { container } = render(<PluginChips plugins={[{ name: 'jwe-decrypt', stillSignsIn: true }, { name: 'gone-auth', notUsed: true }]} />);
    const chips = [...container.querySelectorAll('.cell-plugin')];
    expect(chips.map((c) => c.textContent)).toEqual([`jwe-decrypt${t('cell.plugin.stillUsed')}`, `gone-auth${t('cell.plugin.notUsed')}`]);
    expect(chips[0]).toHaveAttribute('title', `jwe-decrypt: ${t('cell.plugin.stillUsedWhy')}`);
    expect(chips[1]).toHaveAttribute('title', `gone-auth: ${t('cell.plugin.notUsedWhy')}`);
  });

  it('stored off without the field it matches by, it signs nobody in: plainly off, never "still signs in"', () => {
    expect(scopedPlugins({ plugins: { 'key-auth': off } }, 'credential')).toEqual([{ name: 'key-auth', disabled: true }]);
    expect(scopedPlugins({ plugins: { 'basic-auth': { password: 'p', ...off } } }, 'consumer')).toEqual([{ name: 'basic-auth', disabled: true }]);
    // Found by its username, but without a password, or with an empty one, no request passes.
    expect(scopedPlugins({ plugins: { 'basic-auth': { username: 'u', ...off } } }, 'consumer')).toEqual([{ name: 'basic-auth', disabled: true }]);
    expect(scopedPlugins({ plugins: { 'basic-auth': { username: 'u', password: '', ...off } } }, 'consumer')).toEqual([{ name: 'basic-auth', disabled: true }]);
  });

  it("a consumer's plugin that is not built in, before the plugin list has loaded: unclassified, neither off nor still signing in", () => {
    const value = { plugins: { 'my-auth': { token: 't', ...off }, 'my-other': {}, 'limit-count': off } };
    expect(scopedPlugins(value, 'consumer')).toEqual([
      { name: 'limit-count', disabled: true },
      { name: 'my-auth', disabled: true, unclassified: true },
      { name: 'my-other', disabled: false, unclassified: true },
    ]);
    // Once loaded, the list decides.
    const all = { ...pluginFixture().http, 'my-auth': myAuth, 'my-other': { schema: {} } };
    expect(scopedPlugins(value, 'consumer', all)).toEqual([
      { name: 'limit-count', disabled: true },
      { name: 'my-auth', offIgnored: true },
      { name: 'my-other', disabled: false },
    ]);
  });

  it("a group's plugin that is not built in, before the list loads: unclassified, not marked as skipped", () => {
    expect(scopedPlugins({ plugins: { 'my-auth': {} } }, 'consumer_group')).toEqual([{ name: 'my-auth', disabled: false, unclassified: true }]);
    expect(scopedPlugins({ plugins: { 'my-auth': {} } }, 'consumer_group', { 'my-auth': myAuth })).toEqual([{ name: 'my-auth', disabled: false, notApplied: true }]);
  });

  it('the chips: an unclassified plugin stored off reads "marked off" and says why no more is shown; off ignored says so', () => {
    const { container } = render(<PluginChips plugins={[{ name: 'my-auth', disabled: true, unclassified: true }, { name: 'your-auth', offIgnored: true }]} />);
    const chips = [...container.querySelectorAll('.cell-plugin')];
    expect(chips.map((c) => c.textContent)).toEqual([`my-auth${t('cell.plugin.markedOff')}`, `your-auth${t('cell.plugin.offIgnored')}`]);
    expect(chips[0]).toHaveAttribute('title', `my-auth: ${t('cell.plugin.unclassifiedWhy')}`);
    expect(chips[1]).toHaveAttribute('title', `your-auth: ${t('cell.plugin.offIgnoredWhy')}`);
    expect(container.textContent).not.toContain(t('cell.plugin.stillSignsIn'));
  });
});
