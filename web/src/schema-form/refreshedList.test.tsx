// A locked form whose value is read again from APISIX, where another client may have changed it: what is
// open or shown in a row of a list stays with its item, so a secret that was asked for in one row is not
// followed by the secret of the item that takes its place.
import { act, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { schemaOf } from '../test/pluginFixture';
import { renderLocked } from '../test/schemaForm';

const broker = (n: string): Obj => ({ host: n, port: 9092, sasl_config: { mechanism: 'PLAIN', user: `user-${n}`, password: `password-of-${n}` } });
const conf = (...brokers: Obj[]): Obj => ({ kafka_topic: 't', brokers });
/** As APISIX may send the same object the next time: its keys in another order. */
const reordered = (value: Obj): Obj => Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, v !== null && typeof v === 'object' && !Array.isArray(v) ? reordered(v as Obj) : v]));
/** Whose passwords can be read on the page. */
const shown = () => [...(document.body.textContent ?? '').matchAll(/password-of-(\w)/g)].map((m) => m[1]);
const open = async (...names: string[]) => {
  const form = renderLocked(schemaOf('kafka-logger'), conf(...names.map(broker)), { encryptFields: ['brokers.sasl_config.password'] });
  const row = (n: number) => within(screen.getByRole('group', { name: t('sf.list.item', { n }) }));
  await form.user.click(row(2).getByRole('button', { name: t('ui.secret.show') }));
  expect(shown()).toEqual(['b']);
  return form;
};

it('the item before it is gone: still the one that was asked for', async () => {
  const form = await open('a', 'b', 'c');
  form.refresh(conf(broker('b'), broker('c')));
  await act(async () => {});
  expect(shown()).toEqual(['b']);
});

it('the item itself is gone, or another has its place: none', async () => {
  const form = await open('a', 'b', 'c');
  form.refresh(conf(broker('a'), broker('c')));
  expect(shown()).toEqual([]);
});

it('the item was changed: none', async () => {
  const form = await open('a', 'b', 'c');
  form.refresh(conf(broker('a'), { ...broker('b'), port: 9093 }, broker('c')));
  expect(shown()).toEqual([]);
});

it('nothing changed but the order of the keys: it stays', async () => {
  const form = await open('a', 'b', 'c');
  form.refresh(conf(reordered(broker('a')), reordered(broker('b')), reordered(broker('c'))));
  expect(shown()).toEqual(['b']);
});
