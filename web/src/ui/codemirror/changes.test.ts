import { ChangeSet, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { changesTo } from './changes';

const textOf = (s: string) => Text.of(s.split('\n'));

describe('changesTo', () => {
  it('turns any text into any other (every text of up to four lines over three words)', () => {
    const words = ['', 'a', 'bc'];
    let texts: string[][] = [[]];
    const all: string[] = [];
    for (let lines = 1; lines <= 4; lines += 1) {
      texts = texts.flatMap((before) => words.map((word) => [...before, word]));
      all.push(...texts.map((text) => text.join('\n')));
    }
    const wrong: string[] = [];
    for (const a of all) {
      for (const b of all) {
        const doc = textOf(a);
        const got = ChangeSet.of(changesTo(doc, textOf(b)), doc.length).apply(doc).toString();
        if (got !== b) wrong.push(JSON.stringify({ a, b, got }));
      }
    }
    expect(all).toHaveLength(120);
    expect(wrong).toEqual([]);
  });

  it('with as many lines, changes only those that differ', () => {
    expect(changesTo(textOf('a\nb\nc\nd'), textOf('A\nb\nC\nd'))).toEqual([{ from: 0, to: 1, insert: 'A' }, { from: 4, to: 5, insert: 'C' }]);
    expect(changesTo(textOf('a\nb'), textOf('a\nb'))).toEqual([]);
  });

  it('with lines more or fewer, leaves alone those shared at the start and at the end', () => {
    expect(changesTo(textOf('{\n1\n2\n}'), textOf('{\n1\n1.5\n2\n}'))).toEqual([{ from: 3, to: 3, insert: '\n1.5' }]);
    expect(changesTo(textOf('{\n1\n1.5\n2\n}'), textOf('{\n1\n2\n}'))).toEqual([{ from: 3, to: 7, insert: '' }]);
  });
});
