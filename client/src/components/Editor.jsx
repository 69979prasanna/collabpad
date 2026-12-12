// client/src/components/Editor.jsx
// The editing surface. A plain <textarea> stays the single source of input (so
// the RGA diffing in App is unchanged); behind it a "mirror" renders the same
// text line by line with identical typography. The mirror gives line numbers
// that follow wrapped lines, the current-line highlight, and exact positions
// for remote carets and selections (measured with DOM Ranges).
import React, { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

// Line (1-based) and column (0-based) of a string offset.
export function lineColAt(text, pos) {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < pos && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, col: Math.max(0, pos - lineStart) };
}

const Row = memo(function Row({ number, text, current }) {
  return (
    <div className={`editor-row ${current ? 'is-current' : ''}`}>
      <span className="editor-ln">{number}</span>
      <span className="editor-line-text">{text}</span>
    </div>
  );
});

export function Editor({
  text,
  onLocalTextChange,
  remoteCursors = {},
  onCursorChange,
  onCaretChange,
  wrap = true,
  lineNumbers = true,
}) {
  const textareaRef = useRef(null);
  const surfaceRef = useRef(null);
  const mirrorRef = useRef(null);
  const [caretLine, setCaretLine] = useState(1);
  const [focused, setFocused] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);
  const [marks, setMarks] = useState([]);

  const lines = useMemo(() => text.split('\n'), [text]);
  const digits = String(lines.length).length;

  // Re-measure remote carets when the surface changes size (window, sidebars)
  useLayoutEffect(() => {
    const el = surfaceRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setLayoutTick((t) => t + 1));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, []);

  // Position of (line, col) relative to the surface, measured on the mirror.
  const measure = useCallback((line, col) => {
    const mirror = mirrorRef.current;
    const surface = surfaceRef.current;
    if (!mirror || !surface) return null;
    const row = mirror.children[line - 1];
    if (!row) return null;
    const span = row.lastChild;
    const base = surface.getBoundingClientRect();
    const node = span.firstChild;
    let rect;
    if (node) {
      const range = document.createRange();
      const offset = Math.min(col, node.length);
      range.setStart(node, offset);
      range.setEnd(node, offset);
      const rects = range.getClientRects();
      rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    } else {
      rect = span.getBoundingClientRect();
    }
    const lineHeight = parseFloat(getComputedStyle(span).lineHeight) || rect.height || 20;
    // A collapsed range reports the glyph box; centre the caret on the line box.
    const top = node ? rect.top + rect.height / 2 - lineHeight / 2 : rect.top;
    return { left: rect.left - base.left, top: top - base.top, height: lineHeight };
  }, []);

  // Highlight rectangles for a selection between two (line, col) points.
  const measureSelection = useCallback((a, b) => {
    const mirror = mirrorRef.current;
    const surface = surfaceRef.current;
    if (!mirror || !surface) return [];
    const [start, end] =
      a.line < b.line || (a.line === b.line && a.col <= b.col) ? [a, b] : [b, a];
    const base = surface.getBoundingClientRect();
    const out = [];
    const range = document.createRange();
    for (let ln = start.line; ln <= end.line; ln++) {
      const row = mirror.children[ln - 1];
      if (!row) break;
      const span = row.lastChild;
      const node = span.firstChild;
      if (!node) {
        const r = span.getBoundingClientRect();
        out.push({ left: r.left - base.left, top: r.top - base.top, width: 6, height: r.height });
        continue;
      }
      const from = ln === start.line ? Math.min(start.col, node.length) : 0;
      const to = ln === end.line ? Math.min(end.col, node.length) : node.length;
      if (to <= from && ln !== end.line) continue;
      range.setStart(node, from);
      range.setEnd(node, Math.max(from, to));
      for (const r of range.getClientRects()) {
        if (r.width > 0) {
          out.push({ left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height });
        }
      }
    }
    return out;
  }, []);

  // Clamp a remote (line, col) to this replica's text
  const clamp = useCallback(
    (line, col) => {
      const l = Math.min(Math.max(1, line | 0), lines.length);
      return { line: l, col: Math.min(Math.max(0, col | 0), lines[l - 1].length) };
    },
    [lines]
  );

  useLayoutEffect(() => {
    const next = [];
    for (const [siteId, rc] of Object.entries(remoteCursors)) {
      if (!rc || !rc.cursor || !rc.cursor.line) continue;
      const head = clamp(rc.cursor.line, rc.cursor.col);
      const caret = measure(head.line, head.col);
      if (!caret) continue;
      let selection = [];
      const anchor = rc.cursor.anchor;
      if (anchor && anchor.line) {
        selection = measureSelection(clamp(anchor.line, anchor.col), head);
      }
      next.push({ siteId, name: rc.name, color: rc.color, lastSeen: rc.lastSeen, caret, selection });
    }
    setMarks(next);
  }, [remoteCursors, lines, wrap, lineNumbers, layoutTick, measure, measureSelection, clamp]);

  // Track and broadcast the local caret (and selection anchor, if any)
  const reportCaret = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const value = ta.value;
    const backward = ta.selectionDirection === 'backward';
    const caretPos = backward ? ta.selectionStart : ta.selectionEnd;
    const anchorPos = backward ? ta.selectionEnd : ta.selectionStart;
    const head = lineColAt(value, caretPos);
    setCaretLine(head.line);
    if (onCaretChange) {
      onCaretChange({ ...head, selected: Math.abs(ta.selectionEnd - ta.selectionStart) });
    }
    if (onCursorChange) {
      const cursor = { line: head.line, col: head.col, index: caretPos };
      if (anchorPos !== caretPos) cursor.anchor = lineColAt(value, anchorPos);
      onCursorChange(cursor);
    }
  }, [onCursorChange, onCaretChange]);

  const handleChange = (e) => {
    onLocalTextChange(e.target.value, e.target.selectionStart);
    reportCaret();
  };

  // The textarea never scrolls itself; the surrounding pane scrolls instead.
  const pinScroll = (e) => {
    if (e.target.scrollTop) e.target.scrollTop = 0;
    if (wrap && e.target.scrollLeft) e.target.scrollLeft = 0;
  };

  return (
    <div className="editor-scroll">
      <div
        ref={surfaceRef}
        className={`editor-surface ${wrap ? 'is-wrap' : 'is-nowrap'} ${lineNumbers ? '' : 'no-gutter'} ${
          focused ? 'is-focused' : ''
        }`}
        style={{ '--gutter-digits': digits }}
      >
        <div className="editor-mirror" ref={mirrorRef} aria-hidden="true">
          {lines.map((line, i) => (
            <Row key={i} number={i + 1} text={line} current={focused && caretLine === i + 1} />
          ))}
        </div>

        <div className="editor-marks editor-marks-below" aria-hidden="true">
          {marks.flatMap((m) =>
            m.selection.map((r, i) => (
              <div
                key={`${m.siteId}-${i}`}
                className="remote-selection"
                style={{ left: r.left, top: r.top, width: r.width, height: r.height, '--peer': m.color }}
              />
            ))
          )}
        </div>

        <textarea
          ref={textareaRef}
          className="editor-textarea"
          value={text}
          onChange={handleChange}
          onSelect={reportCaret}
          onKeyUp={reportCaret}
          onClick={reportCaret}
          onFocus={() => {
            setFocused(true);
            reportCaret();
          }}
          onBlur={() => setFocused(false)}
          onScroll={pinScroll}
          wrap={wrap ? 'soft' : 'off'}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          data-gramm="false"
          aria-label="Code and text collaborative editor"
          aria-multiline="true"
        />

        {!text && (
          <div className="editor-empty" aria-hidden="true">
            <p className="editor-empty-title">Start writing</p>
            <p className="editor-empty-body">
              Type or paste text. Everyone in this room sees each change as it happens.
            </p>
            <p className="editor-empty-keys">
              <kbd>Ctrl</kbd> <kbd>B</kbd> documents
              <span className="dot-sep" />
              <kbd>Ctrl</kbd> <kbd>.</kbd> people
            </p>
          </div>
        )}

        <div className="editor-marks editor-marks-above" aria-hidden="true">
          {marks.map((m) => (
            <div
              key={m.siteId}
              className="remote-caret"
              style={{ left: m.caret.left, top: m.caret.top, height: m.caret.height, '--peer': m.color }}
            >
              <span
                key={m.lastSeen}
                className={`remote-caret-tag ${m.caret.top < 24 ? 'is-below' : ''}`}
              >
                {m.name}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
