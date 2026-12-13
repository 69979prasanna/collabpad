// Unit tests for local edits as CRDT operations, and for collaborative undo.
// Two replicas exchange the operations each emits, like they would over the
// WebSocket, and must always end with the same text.
import { describe, expect, it } from 'vitest';
import { EngineBridge } from '../engine/engineBridge.js';
import { applySplices, UndoHistory } from './localEdits.js';

function pair() {
  const a = new EngineBridge(1);
  const b = new EngineBridge(2);
  const toB = (op) => b.applyOperation(JSON.parse(JSON.stringify(op)));
  const toA = (op) => a.applyOperation(JSON.parse(JSON.stringify(op)));
  return { a, b, toB, toA };
}

describe('applySplices', () => {
  it('turns splices into operations that converge on the other replica', () => {
    const { a, b, toB } = pair();
    applySplices(a, [{ from: 0, to: 0, insert: 'hello world' }], toB);
    applySplices(
      a,
      [
        { from: 0, to: 5, insert: 'HELLO' },
        { from: 6, to: 11, insert: 'there' },
      ],
      toB
    );
    expect(a.getText()).toBe('HELLO there');
    expect(b.getText()).toBe('HELLO there');
  });

  it('emits deletes in the same wire format as typed edits', () => {
    const { a } = pair();
    const ops = [];
    applySplices(a, [{ from: 0, to: 0, insert: 'ab' }], () => {});
    applySplices(a, [{ from: 0, to: 1, insert: '' }], (op) => ops.push(op));
    expect(ops).toEqual([{ type: 'delete', siteId: 1, clock: 3, targetId: { siteId: 1, clock: 1 } }]);
  });
});

describe('UndoHistory', () => {
  it('undoes and redoes a local edit on both replicas', () => {
    const { a, b, toB } = pair();
    const h = new UndoHistory();
    h.record(applySplices(a, [{ from: 0, to: 0, insert: 'draft' }], toB));
    h.record(applySplices(a, [{ from: 0, to: 5, insert: 'final' }], toB));
    expect(b.getText()).toBe('final');

    expect(h.undo(a, toB).caret).toBe(5);
    expect([a.getText(), b.getText()]).toEqual(['draft', 'draft']);
    h.undo(a, toB);
    expect([a.getText(), b.getText()]).toEqual(['', '']);
    expect(h.canUndo).toBe(false);

    h.redo(a, toB);
    h.redo(a, toB);
    expect([a.getText(), b.getText()]).toEqual(['final', 'final']);
    expect(h.canRedo).toBe(false);
  });

  it("never undoes someone else's typing", () => {
    const { a, b, toB, toA } = pair();
    const h = new UndoHistory();
    h.record(applySplices(a, [{ from: 0, to: 0, insert: 'mine ' }], toB));
    // B types at the end and in the middle of A's text
    applySplices(b, [{ from: 5, to: 5, insert: 'theirs' }], toA);
    applySplices(b, [{ from: 2, to: 2, insert: '+' }], toA);
    expect(a.getText()).toBe('mi+ne theirs');

    h.undo(a, toB);
    expect(a.getText()).toBe('+theirs');
    expect(b.getText()).toBe('+theirs');
  });

  it('puts deleted text back in place, around text others added meanwhile', () => {
    const { a, b, toB, toA } = pair();
    applySplices(b, [{ from: 0, to: 0, insert: 'abcdef' }], toA);
    const h = new UndoHistory();
    h.record(applySplices(a, [{ from: 1, to: 5, insert: '' }], toB)); // removes "bcde"
    expect(b.getText()).toBe('af');
    applySplices(b, [{ from: 1, to: 1, insert: 'X' }], toA); // B types where the gap is
    expect(a.getText()).toBe('aXf');

    h.undo(a, toB);
    expect(a.getText()).toBe(b.getText());
    // Restored characters keep their order; B's X stays next to the gap
    expect(a.getText().replace('X', '')).toBe('abcdef');
  });

  it('merges quick single-character typing into one step', () => {
    const { a } = pair();
    const h = new UndoHistory();
    const noop = () => {};
    let t = 1000;
    for (const ch of 'word') {
      h.record(applySplices(a, [{ from: a.getText().length, to: a.getText().length, insert: ch }], noop), 'char', (t += 100));
    }
    h.record(applySplices(a, [{ from: 4, to: 4, insert: '!' }], noop), 'char', (t += 5000));
    expect(a.getText()).toBe('word!');
    h.undo(a, noop);
    expect(a.getText()).toBe('word');
    h.undo(a, noop);
    expect(a.getText()).toBe('');
  });

  it('starts a new step after a group break, and a new edit clears redo', () => {
    const { a } = pair();
    const h = new UndoHistory();
    const noop = () => {};
    h.record(applySplices(a, [{ from: 0, to: 0, insert: 'a' }], noop), 'char', 1);
    h.breakGroup();
    h.record(applySplices(a, [{ from: 1, to: 1, insert: 'b' }], noop), 'char', 2);
    h.undo(a, noop);
    expect(a.getText()).toBe('a');
    h.record(applySplices(a, [{ from: 1, to: 1, insert: 'c' }], noop), 'other');
    expect(h.canRedo).toBe(false);
  });

  it('skips steps whose text others already deleted', () => {
    const { a, b, toB, toA } = pair();
    const h = new UndoHistory();
    h.record(applySplices(a, [{ from: 0, to: 0, insert: 'one' }], toB));
    h.breakGroup();
    h.record(applySplices(a, [{ from: 3, to: 3, insert: 'two' }], toB));
    applySplices(b, [{ from: 3, to: 6, insert: '' }], toA); // B deletes "two"
    h.undo(a, toB); // nothing left of "two": undoes "one" instead
    expect([a.getText(), b.getText()]).toEqual(['', '']);
  });

  it('survives repeated undo / redo cycles of a replace', () => {
    const { a, b, toB } = pair();
    const h = new UndoHistory();
    h.record(applySplices(a, [{ from: 0, to: 0, insert: 'abc' }], toB));
    h.record(applySplices(a, [{ from: 1, to: 2, insert: 'XY' }], toB));
    for (let i = 0; i < 3; i++) {
      h.undo(a, toB);
      expect(b.getText()).toBe('abc');
      h.redo(a, toB);
      expect(b.getText()).toBe('aXYc');
    }
    h.undo(a, toB);
    h.undo(a, toB);
    expect([a.getText(), b.getText()]).toEqual(['', '']);
  });
});
