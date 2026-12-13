// Unit tests for the editor toolbar's text commands.
import { describe, expect, it } from 'vitest';
import {
  applySplicesToText,
  mapPos,
  toggleInline,
  setHeading,
  headingLevelAt,
  toggleList,
  listKindAt,
  indentLines,
  detectIndent,
  findMatches,
  replaceAllSplices,
} from './textEdits.js';

// Run a command on "text with «selection»" markers and return the same notation
function run(marked, command) {
  const start = marked.indexOf('«');
  const end = marked.indexOf('»') - 1;
  const text = marked.replace('«', '').replace('»', '');
  const result = command(text, start, end);
  if (!result) return null;
  const out = applySplicesToText(text, result.splices);
  const { start: s, end: e } = result.selection;
  return `${out.slice(0, s)}«${out.slice(s, e)}»${out.slice(e)}`;
}

describe('applySplicesToText / mapPos', () => {
  it('applies non-overlapping splices in any order', () => {
    const splices = [
      { from: 0, to: 0, insert: '> ' },
      { from: 4, to: 5, insert: 'XY' },
    ];
    expect(applySplicesToText('abcdef', splices)).toBe('> abcdXYf');
    expect(mapPos(6, splices)).toBe(9);
    expect(mapPos(4, splices)).toBe(6);
  });

  it('moves a position inside a replaced range to the end of the insert', () => {
    expect(mapPos(3, [{ from: 2, to: 5, insert: 'Z' }])).toBe(3);
  });
});

describe('toggleInline', () => {
  const bold = (t, s, e) => toggleInline(t, s, e, '**');

  it('wraps the selection', () => {
    expect(run('say «hello» there', bold)).toBe('say **«hello»** there');
  });

  it('unwraps when the markers sit around the selection', () => {
    expect(run('say **«hello»** there', bold)).toBe('say «hello» there');
  });

  it('unwraps when the selection includes the markers', () => {
    expect(run('say «**hello**» there', bold)).toBe('say «hello» there');
  });

  it('wraps the word at the caret when nothing is selected', () => {
    expect(run('say hel«»lo there', bold)).toBe('say **«hello»** there');
  });

  it('inserts an empty pair outside a word', () => {
    expect(run('say «»', bold)).toBe('say **«»**');
  });

  it('keeps surrounding spaces outside the markers', () => {
    expect(run('a« word »b', (t, s, e) => toggleInline(t, s, e, '_'))).toBe('a _«word»_ b');
  });
});

describe('headings', () => {
  it('sets, changes and clears a heading on the caret line', () => {
    expect(run('one\nt«»wo\nthree', (t, s, e) => setHeading(t, s, e, 2))).toBe('one\n## t«»wo\nthree');
    expect(run('## t«»wo', (t, s, e) => setHeading(t, s, e, 1))).toBe('# t«»wo');
    expect(run('# t«»wo', (t, s, e) => setHeading(t, s, e, 0))).toBe('t«»wo');
  });

  it('returns null when nothing changes', () => {
    expect(run('t«»wo', (t, s, e) => setHeading(t, s, e, 0))).toBeNull();
  });

  it('reads the heading level at a position', () => {
    expect(headingLevelAt('x\n### title', 5)).toBe(3);
    expect(headingLevelAt('#hashtag', 2)).toBe(0);
  });
});

describe('lists', () => {
  it('bullets every selected non-empty line', () => {
    expect(run('«a\n\nb»', (t, s, e) => toggleList(t, s, e, 'bullet'))).toBe('«- a\n\n- b»');
  });

  it('removes bullets when all lines already have them', () => {
    expect(run('«- a\n- b»', (t, s, e) => toggleList(t, s, e, 'bullet'))).toBe('«a\nb»');
  });

  it('numbers lines in order and swaps other list kinds', () => {
    expect(run('«- a\n  b\n- [ ] c»', (t, s, e) => toggleList(t, s, e, 'number'))).toBe('«1. a\n  2. b\n3. c»');
  });

  it('makes a checklist and reports the list kind', () => {
    const out = run('«x\ny»', (t, s, e) => toggleList(t, s, e, 'check'));
    expect(out).toBe('«- [ ] x\n- [ ] y»');
    expect(listKindAt('- [x] done', 3)).toBe('check');
    expect(listKindAt('12. item', 1)).toBe('number');
    expect(listKindAt('plain', 1)).toBeNull();
  });

  it('starts a list on an empty line', () => {
    expect(run('«»', (t, s, e) => toggleList(t, s, e, 'bullet'))).toBe('- «»');
  });

  it('does not include a line the selection only touches at its start', () => {
    expect(run('«a\n»b', (t, s, e) => toggleList(t, s, e, 'bullet'))).toBe('«- a\n»b');
  });
});

describe('indent', () => {
  it('detects the indent unit', () => {
    expect(detectIndent('a\n    b\n        c')).toBe('    ');
    expect(detectIndent('a\n  b\n    c\n  d')).toBe('  ');
    expect(detectIndent('a\n\tb\n\tc')).toBe('\t');
    expect(detectIndent('')).toBe('  ');
  });

  it('indents and outdents selected lines', () => {
    expect(run('«a\nb»', (t, s, e) => indentLines(t, s, e, 1, '  '))).toBe('«  a\n  b»');
    expect(run('  «a\n    b»', (t, s, e) => indentLines(t, s, e, -1, '  '))).toBe('«a\n  b»');
    expect(run('\t«»x', (t, s, e) => indentLines(t, s, e, -1, '  '))).toBe('«»x');
  });

  it('returns null when there is nothing to outdent', () => {
    expect(run('«»x', (t, s, e) => indentLines(t, s, e, -1, '  '))).toBeNull();
  });
});

describe('find and replace', () => {
  it('finds matches, ignoring case by default', () => {
    expect(findMatches('Cat cat CAT', 'cat')).toHaveLength(3);
    expect(findMatches('Cat cat CAT', 'cat', { matchCase: true })).toEqual([{ start: 4, end: 7 }]);
  });

  it('can require whole words', () => {
    expect(findMatches('cat concat cat_x cat', 'cat', { wholeWord: true })).toEqual([
      { start: 0, end: 3 },
      { start: 17, end: 20 },
    ]);
  });

  it('does not overlap matches and ignores an empty query', () => {
    expect(findMatches('aaaa', 'aa')).toHaveLength(2);
    expect(findMatches('abc', '')).toEqual([]);
  });

  it('replaces every match at once', () => {
    const text = 'one two one';
    const splices = replaceAllSplices(findMatches(text, 'one'), '1');
    expect(applySplicesToText(text, splices)).toBe('1 two 1');
  });
});
