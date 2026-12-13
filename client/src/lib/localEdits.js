// client/src/lib/localEdits.js
// Turns local text splices into RGA operations, and keeps an undo history of
// this user's own edits.
//
// Undo is collaborative-safe: history entries point at CRDT character ids, not
// at text offsets, so other people's edits can never be undone by mistake and
// positions stay right however much the document changed in between.
//   - Undoing an insert deletes the characters this user inserted (those that
//     are still there).
//   - Undoing a delete re-inserts each removed character right after its own
//     tombstone, which puts it back exactly where it was, in order, and keeps
//     anything others typed in between where they typed it.
// The engine itself is not changed: everything goes through localInsertAfter /
// localDelete and the operations are sent exactly like typed edits.
import { CharId } from '../engine/engineBridge';

const keyOf = (id) => `${id.siteId}:${id.clock}`;

/** Visible characters in [from, to) as [{ id, value }], in a single pass. */
function visibleRange(engine, from, to) {
  const out = [];
  if (to <= from) return out;
  let index = 0;
  for (const ch of engine.sequence.elements) {
    if (ch.isDeleted) continue;
    if (index >= to) break;
    if (index >= from) out.push({ id: ch.id, value: ch.value });
    index++;
  }
  return out;
}

function idBefore(engine, pos) {
  return pos > 0 ? engine.getIdAt(pos - 1) : CharId.root();
}

/** Insert `text` after `afterId`; returns the new ids. */
function insertAfter(engine, afterId, text, emit) {
  const ids = [];
  let after = afterId;
  // One RGA character per UTF-16 unit, exactly as typed edits always were
  for (let i = 0; i < text.length; i++) {
    const op = engine.localInsertAfter(after, text[i]);
    after = new CharId(op.id.siteId, op.id.clock);
    ids.push(after);
    emit(op);
  }
  return ids;
}

/** Delete the given ids that are still visible; returns what was deleted. */
function deleteIds(engine, ids, emit) {
  const wanted = new Set(ids.map(keyOf));
  const visible = [];
  for (const ch of engine.sequence.elements) {
    if (!ch.isDeleted && wanted.has(keyOf(ch.id))) visible.push({ id: ch.id, value: ch.value });
  }
  for (let i = visible.length - 1; i >= 0; i--) {
    const op = engine.localDelete(visible[i].id);
    if (op) emit(op);
  }
  return visible;
}

/**
 * Apply non-overlapping splices ({ from, to, insert } in offsets of the
 * engine's current text) and return the actions that undo them.
 */
export function applySplices(engine, splices, emit) {
  const undo = [];
  // Highest offset first, so earlier offsets stay valid
  for (const s of [...splices].sort((a, b) => b.from - a.from)) {
    const removed = visibleRange(engine, s.from, s.to);
    if (removed.length) {
      for (let i = removed.length - 1; i >= 0; i--) {
        const op = engine.localDelete(removed[i].id);
        if (op) emit(op);
      }
      undo.push({ op: 'restore', items: removed });
    }
    if (s.insert) {
      const ids = insertAfter(engine, idBefore(engine, s.from), s.insert, emit);
      undo.push({ op: 'delete', ids });
    }
  }
  return undo;
}

// Restoring a character creates a new id for it. `aliases` maps each old id to
// its newest copy so older history entries keep pointing at the live text.
function resolve(aliases, id) {
  let current = id;
  for (let next = aliases.get(keyOf(current)); next; next = aliases.get(keyOf(current))) current = next;
  return current;
}

/** Run one history action; returns its inverse and where the caret belongs. */
function runAction(engine, action, emit, aliases) {
  if (action.op === 'delete') {
    const ids = action.ids.map((id) => resolve(aliases, id));
    const first = ids.find((id) => engine.findIndex(id) !== -1);
    const caret = first ? engine.findIndex(first) : null;
    const items = deleteIds(engine, ids, emit);
    return { inverse: items.length ? { op: 'restore', items } : null, caret };
  }
  // restore: each character goes back right after its own tombstone
  const ids = [];
  for (const item of action.items) {
    const op = engine.localInsertAfter(item.id, item.value);
    const id = new CharId(op.id.siteId, op.id.clock);
    aliases.set(keyOf(item.id), id);
    ids.push(id);
    emit(op);
  }
  const last = ids[ids.length - 1];
  return { inverse: { op: 'delete', ids }, caret: last ? engine.findIndex(last) + 1 : null };
}

const MERGE_MS = 1000;
const LIMIT = 300;

export class UndoHistory {
  constructor() {
    this.undoStack = [];
    this.redoStack = [];
    this.lastKind = null;
    this.lastTime = 0;
    this.aliases = new Map();
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  /** Stop the next edit from merging into the previous one. */
  breakGroup() {
    this.lastKind = null;
  }

  /**
   * Record the undo actions of one local edit. `kind` 'char' (one typed
   * character) and 'backspace' (one deleted character) merge with the previous
   * edit of the same kind when typed in quick succession, like word processors
   * do; anything else is its own step.
   */
  record(actions, kind = 'other', now = Date.now()) {
    if (!actions.length) return;
    this.redoStack = [];
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && kind !== 'other' && kind === this.lastKind && now - this.lastTime < MERGE_MS) {
      top.actions.push(...actions);
    } else {
      this.undoStack.push({ actions: [...actions] });
      if (this.undoStack.length > LIMIT) this.undoStack.shift();
    }
    this.lastKind = kind;
    this.lastTime = now;
  }

  undo(engine, emit) {
    return this._replay(this.undoStack, this.redoStack, engine, emit);
  }

  redo(engine, emit) {
    return this._replay(this.redoStack, this.undoStack, engine, emit);
  }

  // Pop entries until one actually changes something (an entry whose text was
  // all deleted by others has nothing left to undo).
  _replay(from, to, engine, emit) {
    this.lastKind = null;
    while (from.length) {
      const entry = from.pop();
      const inverses = [];
      let caret = null;
      for (let i = entry.actions.length - 1; i >= 0; i--) {
        const result = runAction(engine, entry.actions[i], emit, this.aliases);
        if (result.inverse) inverses.push(result.inverse);
        if (result.caret !== null && result.caret >= 0) caret = result.caret;
      }
      if (inverses.length) {
        to.push({ actions: inverses });
        return { caret };
      }
    }
    return null;
  }
}
