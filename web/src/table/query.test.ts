import { describe, expect, it } from 'vitest';
import { complete, evaluate, parseQuery, writeValue, type FieldValues, type SearchField } from './query';

const field = (id: string): SearchField => ({ id, hint: id, values: () => ({ values: [] }) });
const FIELDS = ['host', 'name', 'plugin', 'plugin-off', 'service'].map(field);

/** The query in short: conditions as "not? field op values", then the words. */
const read = (text: string) => {
  const q = parseQuery(text, FIELDS);
  return {
    conditions: q.conditions.map((c) => `${c.not ? 'not ' : ''}${c.field.id} ${c.op} ${JSON.stringify(c.values.map((v) => v.text))}`),
    words: q.words,
  };
};

describe('parseQuery', () => {
  it('reads conditions among words, in any order', () => {
    expect(read('/v2 host=api.example.com  orders plugin:auth')).toEqual({
      conditions: ['host = ["api.example.com"]', 'plugin : ["auth"]'],
      words: ['/v2', 'orders'],
    });
  });

  it('commas list values, a leading - negates, and field names ignore case', () => {
    expect(read('Host=a,b -plugin=key-auth -PLUGIN-OFF:x').conditions).toEqual(['host = ["a","b"]', 'not plugin = ["key-auth"]', 'not plugin-off : ["x"]']);
  });

  it('quotes hold spaces, commas and escaped quotes; "" is an empty value', () => {
    expect(read('name="my, route",b service="" name="say \\"hi\\" c:\\\\x"')).toEqual({
      conditions: ['name = ["my, route","b"]', 'service = [""]', 'name = ["say \\"hi\\" c:\\\\x"]'],
      words: [],
    });
  });

  it('a quote still open runs to the end of the text', () => {
    expect(read('name="my ro').conditions).toEqual(['name = ["my ro"]']);
  });

  it('a condition without a value yet narrows nothing, and a trailing comma adds no value', () => {
    expect(complete(parseQuery('host= -plugin:', FIELDS))).toEqual([]);
    expect(read('host=a,').conditions).toEqual(['host = ["a"]']);
  });

  it('text that names no field of the kind stays a word: addresses, labels, a leading -, URLs, quotes', () => {
    for (const text of ['10.0.0.1:8080', 'env:prod', '-v2', 'http://x', '"host":"a"', 'hosts:', '=a', ':', '-', '--host=a', '[::1]:80']) {
      expect(read(text), text).toEqual({ conditions: [], words: [text] });
    }
  });

  // EXPLORE-29: "my route" was looked up as `"my` and `route"`, which finds other rows, and nothing said so.
  // LISTS-3: "billing" was looked up with its quotes, which finds only a value that is no longer than that.
  it('quoted text is one word, without its quotes; a quote still open runs to the end', () => {
    expect(read('"my route" host=a orders')).toEqual({ conditions: ['host = ["a"]'], words: ['my route', 'orders'] });
    expect(read('x "say \\"hi there\\" c:\\\\x"').words).toEqual(['x', 'say "hi there" c:\\x']);
    expect(read('"my ro').words).toEqual(['my ro']);
    expect(read('"billing" "v2/orders" "a').words).toEqual(['billing', 'v2/orders', 'a']);
  });

  it('quoted text is never a condition, nor taken for one', () => {
    expect(read('"host=a" name=b')).toEqual({ conditions: ['name = ["b"]'], words: ['host=a'] });
    expect(parseQuery('"hots=abc"', FIELDS).unknownFields).toEqual([]);
  });

  it('any other quote is a character of its word: JSON, text joined to either quote, quotes with nothing in them', () => {
    expect(read('"desc":"my route"').words).toEqual(['"desc":"my', 'route"']);
    expect(read('"my route"s').words).toEqual(['"my', 'route"s']);
    expect(read('-"my route"').words).toEqual(['-"my', 'route"']);
    expect(read('"" x "').words).toEqual(['""', 'x', '"']);
  });

  it('names what looks like a condition on a field there is not', () => {
    expect(parseQuery('hots=abc env:prod a=b x= host=c', FIELDS).unknownFields).toEqual(['hots', 'a']);
  });

  it('says where each condition and value is', () => {
    const text = 'x -host=a,"b c" y';
    const [condition] = parseQuery(text, FIELDS).conditions;
    expect(text.slice(condition?.from, condition?.to)).toBe('-host=a,"b c"');
    expect(condition?.values.map((v) => text.slice(v.from, v.to))).toEqual(['a', '"b c"']);
  });

  it('never fails, whatever is typed', () => {
    for (const text of ['host="', 'host="\\', 'host=,,', 'host=""x', 'host="a"b', ',', '"', '\\', 'host=\u0000', '  ']) expect(() => parseQuery(text, FIELDS), text).not.toThrow();
  });
});

describe('evaluate', () => {
  const says = (text: string, values: FieldValues) => {
    const [condition] = parseQuery(text, FIELDS).conditions;
    if (!condition) throw new Error('no condition');
    return evaluate(condition, values);
  };

  it('= is the whole value and : a part of it, ignoring case; any value of either side will do', () => {
    const values = { values: ['API.example.com', 'shop.example.com'] };
    expect(says('host=api.example.com', values)).toBe('yes');
    expect(says('host=example', values)).toBe('no');
    expect(says('host:EXAMPLE', values)).toBe('yes');
    expect(says('host=x,shop.example.com', values)).toBe('yes');
    expect(says('-host=api.example.com', values)).toBe('no');
    expect(says('-host=x', values)).toBe('yes');
  });

  it('"" is "not set"', () => {
    expect(says('service=""', { values: [] })).toBe('yes');
    expect(says('service:""', { values: ['a'] })).toBe('no');
    expect(says('-service=""', { values: ['a'] })).toBe('yes');
    expect(says('service="",a', { values: ['a'] })).toBe('yes');
  });

  it('what is not known yet decides neither a condition nor its negation, unless a known value already does', () => {
    for (const missing of ['loading', ['services']] satisfies FieldValues['missing'][]) {
      expect(says('plugin=a', { values: ['b'], missing })).toBe('unknown');
      expect(says('-plugin=a', { values: ['b'], missing })).toBe('unknown');
      expect(says('plugin=""', { values: [], missing })).toBe('unknown');
      expect(says('-plugin=""', { values: [], missing })).toBe('unknown');
      expect(says('plugin=b', { values: ['b'], missing })).toBe('yes');
      expect(says('-plugin=b', { values: ['b'], missing })).toBe('no');
      expect(says('plugin=""', { values: ['b'], missing })).toBe('no');
      expect(says('-plugin=""', { values: ['b'], missing })).toBe('yes');
    }
  });
});

describe('writeValue', () => {
  it('writes a value so that it reads back the same', () => {
    for (const value of ['a', '', 'my route', 'a,b', 'say "hi"', 'c:\\x', 'c:\\x y', '\\', '"', '*.example.com', ' ']) {
      const [condition] = parseQuery(`name=${writeValue(value)} z`, FIELDS).conditions;
      expect(condition?.values.map((v) => v.text), value).toEqual([value]);
    }
    expect(writeValue('api.example.com')).toBe('api.example.com');
  });
});
