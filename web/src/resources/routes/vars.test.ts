import { describe, expect, it } from 'vitest';
import { blankRow, conditionCount, conditionOf, edited, representable, rowsFor, rowsOf, valueOfRows, type Row } from './vars';

describe('which conditions the rows can show', () => {
  it.each([
    [['arg_a', '==', '1']],
    [['arg_a', '!', '~~', '^a']],
    [['arg_age', '>', 18]],
    [['arg_id', 'IN', ['a', 'b']]],
    [['remote_addr', 'ipmatch', '10.0.0.0/8']],
    [['http_x', 'has', 'v']],
  ])('%j', (raw) => {
    expect(conditionOf(raw)).toBeDefined();
  });

  it.each([
    ['the two-element shorthand', ['arg_a', '1']],
    ['a group', ['OR', ['a', '==', '1'], ['b', '==', '2']]],
    ['a variable named like a logic operator', ['and', '==', '1']],
    ['four elements without "!"', ['a', 'x', '==', '1']],
    ['an unknown operator', ['a', '=~', '1']],
    ['`in` with a string', ['a', 'in', 'x']],
    // lua-resty-expr compares list items with == and no tonumber: 1 and "1" differ, and tags can't show which.
    ['`in` with a number in its list', ['post_arg.id', 'in', [1, 2]]],
    ['`in` with a mixed list', ['a', 'in', ['x', 1]]],
    ['`ipmatch` with a number in its list', ['remote_addr', 'ipmatch', [1]]],
    ['an object value', ['a', '==', { x: 1 }]],
    ['a nested list', [['a', '==', '1']]],
  ])('not %s', (_, raw) => {
    expect(conditionOf(raw)).toBeUndefined();
  });

  it('a value is representable when it is nothing, an empty table or a flat list of conditions', () => {
    expect(representable(undefined)).toBe(true);
    expect(representable([])).toBe(true);
    expect(representable([['a', '==', '1']])).toBe(true);
    expect(representable([['a', '==', '1'], ['OR', ['a', '==', '1'], ['b', '==', '2']]])).toBe(false);
    // Final wave E3: an empty object is an empty Lua table, an empty list to APISIX.
    expect(representable({})).toBe(true);
    expect(representable({ a: 1 })).toBe(false);
  });

  it('rows made from a value give it back unchanged, an uppercase operator and a string ipmatch included', () => {
    const value = [['arg_id', 'IN', ['a', 'b']], ['remote_addr', '!', 'ipmatch', '10.0.0.0/8'], ['arg_n', '==', 2], ['post_arg.tags', 'has', 7]];
    expect(valueOfRows(rowsOf(value))).toEqual(value);
  });
});

describe('a row that holds input keeps its last good condition in the value', () => {
  it('in its place, between the others', () => {
    const rows = rowsOf([['a', '==', '1'], ['b', '>', 2], ['c', '==', '3']]);
    const held = rows.map((row, i) => (i === 1 ? edited(row, { text: 'abc' }) : row));
    expect(valueOfRows(held)).toEqual([['a', '==', '1'], ['b', '>', 2], ['c', '==', '3']]);
    // Fixed, the new condition takes its place.
    const fixed = held.map((row, i) => (i === 1 ? edited(row, { text: '3' }) : row));
    expect(valueOfRows(fixed)).toEqual([['a', '==', '1'], ['b', '>', 3], ['c', '==', '3']]);
    // Held again, the last good one is the fixed one.
    const again = fixed.map((row, i) => (i === 1 ? edited(row, { variable: '' }) : row));
    expect(valueOfRows(again)).toEqual([['a', '==', '1'], ['b', '>', 3], ['c', '==', '3']]);
  });

  it('a row that never had a condition puts nothing in the value while it holds', () => {
    const rows = [...rowsOf([['a', '==', '1']]), edited(blankRow(), { text: 'v' })];
    expect(valueOfRows(rows)).toEqual([['a', '==', '1']]);
  });

  it('a number stays a number for has, ~~ and ~*, as it does for == and ~=', () => {
    for (const op of ['has', '~~', '~*', '==', '~=']) {
      const [row] = rowsOf([['x', op, 7]]);
      if (!row) throw new Error('no row');
      expect(valueOfRows([edited(row, { not: true })]), op).toEqual([['x', '!', op, 7]]);
    }
  });
});

// LISTS-11. One wrong choice of operator and back left the first value of the list.
describe('a list, when the operator is changed to one that takes a single value and back', () => {
  const change = (...patches: Parameters<typeof edited>[1][]) => {
    const [row] = rowsOf([['arg_a', 'in', ['1', '2', '3']]]);
    if (!row) throw new Error('no row');
    return valueOfRows([patches.reduce<Row>((now, patch) => edited(now, patch), row)]);
  };

  it('the first value stands for it meanwhile; back, the whole list is there again', () => {
    expect(change({ op: '==' })).toEqual([['arg_a', '==', '1']]);
    expect(change({ op: '==' }, { op: 'in' })).toEqual([['arg_a', 'in', ['1', '2', '3']]]);
    // By way of others, a number and not among them, and to the other operator that takes a list.
    expect(change({ op: '==' }, { op: '>' }, { not: true }, { op: 'ipmatch' })).toEqual([['arg_a', '!', 'ipmatch', ['1', '2', '3']]]);
    // Emptied, the value is no other one.
    expect(change({ op: '==' }, { text: '' }, { op: 'in' })).toEqual([['arg_a', 'in', ['1', '2', '3']]]);
  });

  it('another value typed meanwhile is the list then, and the old one is not brought back later', () => {
    expect(change({ op: '==' }, { text: '7' }, { op: 'in' })).toEqual([['arg_a', 'in', ['7']]]);
    expect(change({ op: '==' }, { text: '7' }, { op: 'in' }, { list: [] }, { op: '==' }, { op: 'in' })).toEqual([['arg_a', 'in', []]]);
  });

  it('a list changed after it came back is the one that counts', () => {
    expect(change({ op: '==' }, { op: 'in' }, { list: ['1', '9'] }, { op: '==' }, { op: 'in' })).toEqual([['arg_a', 'in', ['1', '9']]]);
  });
});

// Live on 3.20: ["arg_x ","==","1"] never matches, though APISIX takes it.
describe('spaces around a variable', () => {
  it('typed ones are left out, those inside kept', () => {
    const typed = (variable: string) => valueOfRows([edited(edited(blankRow(), { variable }), { text: '1' })]);
    expect(typed(' arg_x ')).toEqual([['arg_x', '==', '1']]);
    expect(typed('post_arg.first name ')).toEqual([['post_arg.first name', '==', '1']]);
  });

  it('stored ones are sent back as they are, unless the variable itself is changed', () => {
    const [stored] = rowsOf([['arg_x ', '==', '1']]);
    if (!stored) throw new Error('no row');
    expect(valueOfRows([edited(stored, { text: '2' })])).toEqual([['arg_x ', '==', '2']]);
    expect(valueOfRows([edited(stored, { variable: 'arg_y ' })])).toEqual([['arg_y', '==', '1']]);
  });
});

describe('rows for a value from outside (fix round 2)', () => {
  it('a held row whose condition the value no longer has is kept as a new row that sends nothing', () => {
    const rows = rowsOf([['a', '==', '1'], ['b', '>', 2]]);
    const held = rows.map((row, i) => (i === 1 ? edited(row, { text: 'abc' }) : row));
    // Elsewhere, b's condition was removed.
    const next = rowsFor([['a', '==', '1']], held);
    expect(next).toHaveLength(2);
    expect(next[1]?.text).toBe('abc');
    expect(valueOfRows(next)).toEqual([['a', '==', '1']]);
    // An edit to another row later does not send b's old condition again.
    const later = next.map((row, i) => (i === 0 ? edited(row, { text: '2' }) : row));
    expect(valueOfRows(later)).toEqual([['a', '==', '2']]);
  });

  it('two held rows with the same last condition, against a value holding it once: it is sent once', () => {
    const rows = rowsOf([['a', '>', 1], ['a', '>', 1]]).map((row) => edited(row, { text: 'x' }));
    expect(valueOfRows(rows)).toEqual([['a', '>', 1], ['a', '>', 1]]);
    const next = rowsFor([['a', '>', 1]], rows);
    expect(valueOfRows(next)).toEqual([['a', '>', 1]]);
  });
});

describe('conditionCount', () => {
  const A = ['arg_a', '==', '1'];
  const B = ['arg_b', '!', '==', '2'];

  it.each([
    ['none', undefined, 0],
    ['an empty list', [], 0],
    ['an empty object, which APISIX takes as an empty list', {}, 0],
    ['a flat list', [A, B], 2],
    ['the whole list as one group', ['OR', A, B], 2],
    ['a group in the list', [A, ['OR', A, B]], 3],
    ['groups in groups', ['!AND', A, ['OR', B, ['AND', A, B]]], 4],
    // lua-resty-expr upper-cases a group's word (v1.lua 260).
    ['a lower-case group word', [['or', A, B]], 2],
  ])('%s', (_, vars, count) => {
    expect(conditionCount(vars)).toBe(count);
  });
});
