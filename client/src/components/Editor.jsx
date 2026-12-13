// client/src/components/Editor.jsx
// The editing surface. A plain <textarea> stays the single source of input (so
// the RGA diffing in App is unchanged); behind it a "mirror" renders the same
// text line by line with identical typography. The mirror gives line numbers
// that follow wrapped lines, the current-line highlight, and exact positions
// for remote carets and selections (measured with DOM Ranges).
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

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

// Offset of the first character of every line
function lineStartsOf(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

function lineColFromStarts(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, col: pos - starts[lo] };
}

// Formatting marks: spaces and tabs get a drawn symbol (a pseudo-element, so
// the text and its width stay exactly as typed), line ends get a pilcrow.
function renderMarks(text, isLast) {
  const parts = [];
  let run = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') {
      if (run) parts.push(run);
      run = '';
      parts.push(
        <span key={i} className={ch === ' ' ? 'ws ws-space' : 'ws ws-tab'}>
          {ch}
        </span>
      );
    } else {
      run += ch;
    }
  }
  if (run) parts.push(run);
  if (!isLast) parts.push(<span key="eol" className="ws-eol" />);
  return parts;
}

const Row = memo(function Row({ number, text, current, marks, isLast }) {
  return (
    <div className={`editor-row ${current ? 'is-current' : ''}`}>
      <span className="editor-ln">{number}</span>
      <span className="editor-line-text">{marks ? renderMarks(text, isLast) : text}</span>
    </div>
  );
});

// Text node and offset for column `col` of a mirror line (which may be split
// into several text nodes when formatting marks are shown).
function pointAt(span, col) {
  const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
  let remaining = col;
  let last = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    last = node;
    if (remaining <= node.length) return [node, remaining];
    remaining -= node.length;
  }
  return last ? [last, last.length] : null;
}

export const Editor = forwardRef(function Editor(
  {
    text,
    onLocalTextChange,
    remoteCursors = {},
    onCursorChange,
    onCaretChange,
    onKeyCommand,
    onHistoryBoundary,
    onNativeHistory,
    wrap = true,
    lineNumbers = true,
    showMarks = false,
    spellcheck = false,
    fontFamily,
    fontSize = 13.5,
    highlights = [],
    activeHighlight = -1,
  },
  ref
) {
  const textareaRef = useRef(null);
  const scrollRef = useRef(null);
  const surfaceRef = useRef(null);
  const mirrorRef = useRef(null);
  const pendingSelectionRef = useRef(null);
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
    const point = col > 0 || span.firstChild ? pointAt(span, col) : null;
    const node = point ? point[0] : null;
    let rect;
    if (node) {
      const range = document.createRange();
      range.setStart(node, point[1]);
      range.setEnd(node, point[1]);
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
      const length = span.textContent.length;
      if (!length) {
        if (ln === end.line && ln !== start.line) continue;
        const r = span.getBoundingClientRect();
        out.push({ left: r.left - base.left, top: r.top - base.top, width: 6, height: r.height });
        continue;
      }
      const from = ln === start.line ? Math.min(start.col, length) : 0;
      const to = ln === end.line ? Math.min(end.col, length) : length;
      if (to <= from) continue;
      const a = pointAt(span, from);
      const b = pointAt(span, to);
      range.setStart(a[0], a[1]);
      range.setEnd(b[0], b[1]);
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
  }, [remoteCursors, lines, wrap, lineNumbers, showMarks, fontFamily, fontSize, layoutTick, measure, measureSelection, clamp]);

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
      onCaretChange({ ...head, pos: caretPos, selected: Math.abs(ta.selectionEnd - ta.selectionStart) });
    }
    if (onCursorChange) {
      const cursor = { line: head.line, col: head.col, index: caretPos };
      if (anchorPos !== caretPos) cursor.anchor = lineColAt(value, anchorPos);
      onCursorChange(cursor);
    }
  }, [onCursorChange, onCaretChange]);

  // Find-and-replace highlights (capped so huge match counts stay fast)
  const lineStarts = useMemo(() => lineStartsOf(text), [text]);
  const [hitRects, setHitRects] = useState([]);
  useLayoutEffect(() => {
    if (!highlights.length) {
      setHitRects((prev) => (prev.length ? [] : prev));
      return;
    }
    const out = [];
    const limit = Math.min(highlights.length, 400);
    const first = activeHighlight >= limit ? activeHighlight : -1;
    const indexes = [...Array(limit).keys()];
    if (first >= 0) indexes.push(first);
    for (const i of indexes) {
      const h = highlights[i];
      const rects = measureSelection(lineColFromStarts(lineStarts, h.start), lineColFromStarts(lineStarts, h.end));
      for (const r of rects) out.push({ ...r, current: i === activeHighlight, key: `${i}-${out.length}` });
    }
    setHitRects(out);
  }, [highlights, activeHighlight, lineStarts, wrap, lineNumbers, showMarks, fontFamily, fontSize, layoutTick, measureSelection]);

  // Apply a selection requested together with an edit, once the new text is in
  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    const ta = textareaRef.current;
    if (!pending || !ta) return;
    pendingSelectionRef.current = null;
    const max = ta.value.length;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(Math.min(pending.start, max), Math.min(pending.end, max));
    scrollToOffset(Math.min(pending.end, max));
    reportCaret();
  });

  // Keep the given text offset visible inside the scrolling pane
  const scrollToOffset = useCallback(
    (pos) => {
      const scroller = scrollRef.current;
      const surface = surfaceRef.current;
      const ta = textareaRef.current;
      if (!scroller || !surface || !ta) return;
      const { line, col } = lineColAt(ta.value, pos);
      const caret = measure(line, col);
      if (!caret) return;
      const sRect = scroller.getBoundingClientRect();
      const base = surface.getBoundingClientRect();
      const top = base.top - sRect.top + scroller.scrollTop + caret.top;
      const margin = caret.height * 3;
      if (top < scroller.scrollTop + margin) {
        scroller.scrollTop = Math.max(0, top - margin);
      } else if (top + caret.height > scroller.scrollTop + scroller.clientHeight - margin) {
        scroller.scrollTop = top + caret.height - scroller.clientHeight + margin;
      }
      const left = base.left - sRect.left + scroller.scrollLeft + caret.left;
      if (left < scroller.scrollLeft + 40 || left > scroller.scrollLeft + scroller.clientWidth - 40) {
        scroller.scrollLeft = Math.max(0, left - scroller.clientWidth / 2);
      }
    },
    [measure]
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: () => textareaRef.current && textareaRef.current.focus({ preventScroll: true }),
      getSelection: () => {
        const ta = textareaRef.current;
        if (!ta) return { start: 0, end: 0 };
        return { start: ta.selectionStart, end: ta.selectionEnd };
      },
      // Select now (text unchanged) or right after the next text update
      select: (start, end, { afterUpdate = false } = {}) => {
        if (afterUpdate) {
          pendingSelectionRef.current = { start, end };
          return;
        }
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(start, end);
        scrollToOffset(end);
        reportCaret();
      },
      scrollToOffset,
    }),
    [scrollToOffset, reportCaret]
  );

  // The browser's own Edit > Undo / Redo (and some IMEs) arrive as beforeinput
  // events; route them to the CRDT history instead of the textarea's.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta || !onNativeHistory) return undefined;
    const handle = (e) => {
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault();
        onNativeHistory(e.inputType === 'historyUndo' ? 'undo' : 'redo');
      }
    };
    ta.addEventListener('beforeinput', handle);
    return () => ta.removeEventListener('beforeinput', handle);
  }, [onNativeHistory]);


  const handleChange = (e) => {
    onLocalTextChange(e.target.value, e.target.selectionStart);
    reportCaret();
  };

  const NAV_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];
  const handleKeyDown = (e) => {
    if (onKeyCommand) onKeyCommand(e);
    if (!e.defaultPrevented && NAV_KEYS.includes(e.key) && onHistoryBoundary) onHistoryBoundary();
  };

  const surfaceStyle = {
    '--gutter-digits': digits,
    '--editor-size': `${fontSize}px`,
    '--editor-line': `${Math.round(fontSize * 1.75)}px`,
  };
  if (fontFamily) surfaceStyle['--editor-font'] = fontFamily;

  // The textarea never scrolls itself; the surrounding pane scrolls instead.
  const pinScroll = (e) => {
    if (e.target.scrollTop) e.target.scrollTop = 0;
    if (wrap && e.target.scrollLeft) e.target.scrollLeft = 0;
  };

  return (
    <div className="editor-scroll" ref={scrollRef}>
      <div
        ref={surfaceRef}
        className={`editor-surface ${wrap ? 'is-wrap' : 'is-nowrap'} ${lineNumbers ? '' : 'no-gutter'} ${
          focused ? 'is-focused' : ''
        } ${showMarks ? 'show-marks' : ''}`}
        style={surfaceStyle}
      >
        <div className="editor-mirror" ref={mirrorRef} aria-hidden="true">
          {lines.map((line, i) => (
            <Row
              key={i}
              number={i + 1}
              text={line}
              current={focused && caretLine === i + 1}
              marks={showMarks}
              isLast={i === lines.length - 1}
            />
          ))}
        </div>

        <div className="editor-marks editor-marks-below" aria-hidden="true">
          {hitRects.map((r) => (
            <div
              key={r.key}
              className={`find-hit ${r.current ? 'is-current' : ''}`}
              style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
            />
          ))}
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
          onKeyDown={handleKeyDown}
          onClick={reportCaret}
          onMouseDown={onHistoryBoundary}
          onFocus={() => {
            setFocused(true);
            reportCaret();
          }}
          onBlur={() => setFocused(false)}
          onScroll={pinScroll}
          wrap={wrap ? 'soft' : 'off'}
          spellCheck={spellcheck}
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
});
