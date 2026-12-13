// client/src/components/DocumentPane.jsx
// The central column: formatting ribbon, document header (title, room), find
// bar, the editor (with an optional Markdown preview), and a status bar with
// caret position, size and sync state.
//
// Every toolbar command is turned into splices of the plain text and handed to
// onEdit, which applies them as ordinary CRDT operations: they sync, merge and
// work offline exactly like typing.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { Editor } from './Editor';
import { TitleInput } from './Primitives';
import { Ribbon, FONTS } from './Ribbon';
import { FindBar } from './FindBar';
import { renderMarkdown } from '../lib/markdown';
import { useDictation } from '../hooks/useDictation';
import { buildExport, exportFormats, extensionOf } from '../lib/exportFile';
import {
  toggleInline,
  setHeading,
  headingLevelAt,
  toggleList,
  listKindAt,
  indentLines,
  findMatches,
  replaceAllSplices,
} from '../lib/textEdits';


async function writeClipboard(textToCopy) {
  try {
    await navigator.clipboard.writeText(textToCopy);
    return true;
  } catch {
    // Older browsers / insecure origins: fall back to the selection-based copy
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

function MarkdownPreview({ text }) {
  const content = useMemo(() => renderMarkdown(text), [text]);
  return (
    <section className="md-preview" aria-label="Markdown preview">
      <div className="md-preview-inner">
        {text.trim() ? content : <p className="md-empty">Nothing to preview yet.</p>}
      </div>
    </section>
  );
}

export function DocumentPane({
  docId,
  docTitle,
  fileName,
  onRenameDoc,
  text,
  onLocalTextChange,
  onEdit,
  onUndo,
  onRedo,
  onHistoryBoundary,
  canUndo,
  canRedo,
  remoteCursors,
  onCursorChange,
  connectionStatus,
  queuedCount,
  pendingCount,
  editorPrefs,
  onEditorPrefs,
  onCopyId,
}) {
  const editorRef = useRef(null);
  const [caret, setCaret] = useState({ line: 1, col: 0, selected: 0, pos: 0 });
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef(0);

  const say = useCallback((message) => {
    clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = setTimeout(() => setNotice(''), 4000);
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  const stats = useMemo(() => {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return { chars: text.length, words, lines: text ? text.split('\n').length : 1 };
  }, [text]);

  const preview = ['split', 'only'].includes(editorPrefs.preview) ? editorPrefs.preview : 'off';
  const editingDisabled = preview === 'only';

  // ------------------------------------------------------------ Editing core

  const selection = () => (editorRef.current ? editorRef.current.getSelection() : { start: 0, end: 0 });

  // Apply an edit and put the selection where the command wants it
  const edit = useCallback(
    (splices, sel) => {
      if (!splices.length) return;
      onEdit(splices);
      if (sel && editorRef.current) editorRef.current.select(sel.start, sel.end, { afterUpdate: true });
    },
    [onEdit]
  );

  const runTextCommand = (fn) => {
    const { start, end } = selection();
    const result = fn(text, start, end);
    if (result) edit(result.splices, result.selection);
    else requestAnimationFrame(() => editorRef.current && editorRef.current.focus());
  };

  const insertText = useCallback(
    (value, { spaceBefore = false } = {}) => {
      const ed = editorRef.current;
      if (!ed) return;
      const { start, end } = ed.getSelection();
      let insert = value;
      if (spaceBefore && start > 0 && !/\s/.test(text[start - 1])) insert = ` ${insert}`;
      const caretAt = start + insert.length;
      edit([{ from: start, to: end, insert }], { start: caretAt, end: caretAt });
    },
    [text, edit]
  );

  const undo = () => {
    const at = onUndo();
    if (at !== null && at !== undefined && editorRef.current) editorRef.current.select(at, at, { afterUpdate: true });
  };
  const redo = () => {
    const at = onRedo();
    if (at !== null && at !== undefined && editorRef.current) editorRef.current.select(at, at, { afterUpdate: true });
  };

  // ------------------------------------------------------------ Dictation

  const dictation = useDictation((phrase) => insertText(phrase, { spaceBefore: true }));
  useEffect(() => {
    if (dictation.error) say(dictation.error);
  }, [dictation.error, say]);
  // Stop listening when switching documents
  const stopDictation = dictation.stop;
  useEffect(() => stopDictation, [docId, stopDictation]);

  // --------------------------------------------------------- Find / replace

  const [findMode, setFindMode] = useState(null); // null | 'find' | 'replace'
  const [focusToken, setFocusToken] = useState({ field: 'find' });
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [activeMatch, setActiveMatch] = useState(0);
  const [findMessage, setFindMessage] = useState('');

  const matches = useMemo(
    () => (findMode ? findMatches(text, query, { matchCase, wholeWord }) : []),
    [findMode, text, query, matchCase, wholeWord]
  );
  const current = matches.length ? Math.min(activeMatch, matches.length - 1) : -1;

  const reveal = (index) => {
    const m = matches[index];
    if (m && editorRef.current) editorRef.current.scrollToOffset(m.start);
  };

  // New search: jump to the first match at or after the caret
  useEffect(() => {
    if (!findMode || !query) return;
    const found = findMatches(text, query, { matchCase, wholeWord });
    const { start } = selection();
    const idx = Math.max(0, found.findIndex((m) => m.start >= start));
    setActiveMatch(idx);
    if (found[idx] && editorRef.current) editorRef.current.scrollToOffset(found[idx].start);
    setFindMessage('');
    // Only when the search itself changes, not on every edit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, matchCase, wholeWord, findMode]);

  const openFind = (mode) => {
    const { start, end } = selection();
    const picked = text.slice(start, end);
    if (picked && !picked.includes('\n') && picked.length <= 200) setQuery(picked);
    setFindMode((prev) => (prev === 'replace' && mode === 'find' ? 'replace' : mode));
    setFocusToken({ field: mode === 'replace' && query && !picked ? 'replace' : 'find' });
  };

  const closeFind = () => {
    const m = matches[current];
    setFindMode(null);
    setFindMessage('');
    if (editorRef.current) {
      if (m) editorRef.current.select(m.start, m.end);
      else editorRef.current.focus();
    }
  };

  const step = (dir) => {
    if (!matches.length) return;
    const next = (current + dir + matches.length) % matches.length;
    setActiveMatch(next);
    reveal(next);
  };

  const replaceOne = () => {
    const m = matches[current];
    if (!m) return;
    onEdit([{ from: m.start, to: m.end, insert: replacement }]);
    setFindMessage('');
    // The next match now has the same index (or wraps to the first)
    if (current >= matches.length - 1) setActiveMatch(0);
  };

  const replaceAll = () => {
    if (!matches.length) return;
    const n = matches.length;
    onEdit(replaceAllSplices(matches, replacement));
    setFindMessage(`Replaced ${n.toLocaleString()} ${n === 1 ? 'match' : 'matches'}`);
  };

  // ------------------------------------------------------------- Commands

  // Name used to pick the export formats: the title, or the title plus the
  // uploaded file's extension when a rename dropped it ("Hello" from Hello.java)
  const fileExt = extensionOf(fileName);
  const exportName = extensionOf(docTitle) || !fileExt ? docTitle : `${docTitle}.${fileExt}`;
  const formats = useMemo(() => exportFormats(exportName), [exportName]);

  const handleDownload = (formatId) => {
    const { blob, filename } = buildExport(text, formatId, exportName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onCommand = async (name, arg) => {
    const ed = editorRef.current;
    switch (name) {
      case 'undo':
        return undo();
      case 'redo':
        return redo();
      case 'copy':
      case 'cut': {
        const { start, end } = selection();
        if (start === end) return undefined;
        const ok = await writeClipboard(text.slice(start, end));
        if (!ok) return say('Your browser blocked the clipboard. Use Ctrl+C or Ctrl+X instead.');
        if (name === 'cut') edit([{ from: start, to: end, insert: '' }], { start, end: start });
        else say('Copied');
        return undefined;
      }
      case 'paste': {
        try {
          const clip = await navigator.clipboard.readText();
          if (clip) insertText(clip.replace(/\r\n?/g, '\n'));
        } catch {
          say('Your browser blocked reading the clipboard. Press Ctrl+V to paste.');
          if (ed) ed.focus();
        }
        return undefined;
      }
      case 'inline':
        return runTextCommand((t, s, e) => toggleInline(t, s, e, arg));
      case 'heading':
        return runTextCommand((t, s, e) => setHeading(t, s, e, arg));
      case 'list':
        return runTextCommand((t, s, e) => toggleList(t, s, e, arg));
      case 'indent':
        return runTextCommand((t, s, e) => indentLines(t, s, e, arg));
      case 'find':
        return openFind('find');
      case 'replace':
        return findMode === 'replace' ? closeFind() : openFind('replace');
      case 'selectAll':
        if (ed) ed.select(0, text.length);
        return undefined;
      case 'dictate':
        if (dictation.listening) dictation.stop();
        else {
          if (ed) ed.focus();
          dictation.start();
        }
        return undefined;
      case 'download':
        return handleDownload(arg);
      default:
        return undefined;
    }
  };

  // Shortcuts while typing in the editor
  const handleKeyCommand = (e) => {
    if (e.key === 'Escape' && findMode) {
      e.preventDefault();
      closeFind();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault();
      redo();
    } else if (key === 'f' && !e.shiftKey) {
      e.preventDefault();
      openFind('find');
    } else if (key === 'h' && !e.shiftKey) {
      e.preventDefault();
      openFind('replace');
    } else if (e.key === ']' || e.key === '[') {
      e.preventDefault();
      onCommand('indent', e.key === ']' ? 1 : -1);
    }
  };

  const handleNativeHistory = useCallback((kind) => (kind === 'undo' ? undo() : redo()), [onUndo, onRedo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close find when the document changes
  useEffect(() => {
    setFindMode(null);
    setFindMessage('');
  }, [docId]);

  const handleCopyId = async () => {
    const ok = await onCopyId(docId);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const caretPos = Math.min(caret.pos || 0, text.length);
  const syncText =
    connectionStatus === 'online'
      ? 'Synced'
      : connectionStatus === 'connecting'
      ? 'Connecting…'
      : queuedCount > 0
      ? `Offline · ${queuedCount} edit${queuedCount === 1 ? '' : 's'} waiting`
      : 'Offline';

  return (
    <main className="doc-pane" aria-label="Document">
      <Ribbon
        canUndo={canUndo}
        canRedo={canRedo}
        hasSelection={caret.selected > 0}
        editingDisabled={editingDisabled}
        headingLevel={headingLevelAt(text, caretPos)}
        listKind={listKindAt(text, caretPos)}
        prefs={editorPrefs}
        onPrefs={onEditorPrefs}
        dictation={dictation}
        findOpen={findMode}
        downloadFormats={formats}
        onCommand={onCommand}
      />

      <div className="doc-header">
        <div className="doc-header-main">
          <TitleInput className="doc-title" value={docTitle} onCommit={onRenameDoc} label="Document title (large)" />
          <div className="doc-meta">
            <button type="button" className="room-chip" onClick={handleCopyId} data-tip="Copy room ID">
              <span className="room-chip-label">Room</span>
              <span className="room-chip-id">{docId}</span>
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </button>
            <span className="doc-meta-text">
              {stats.words.toLocaleString()} words · {stats.chars.toLocaleString()} characters
            </span>
          </div>
        </div>
      </div>

      {findMode && !editingDisabled && (
        <FindBar
          showReplace={findMode === 'replace'}
          focusToken={focusToken}
          query={query}
          onQuery={setQuery}
          replacement={replacement}
          onReplacement={setReplacement}
          matchCase={matchCase}
          onMatchCase={setMatchCase}
          wholeWord={wholeWord}
          onWholeWord={setWholeWord}
          count={matches.length}
          current={current}
          onNext={() => step(1)}
          onPrev={() => step(-1)}
          onReplace={replaceOne}
          onReplaceAll={replaceAll}
          onToggleReplace={() => setFindMode((m) => (m === 'replace' ? 'find' : 'replace'))}
          onClose={closeFind}
          message={findMessage}
        />
      )}

      {dictation.listening && (
        <div className="dictation-bar" role="status">
          <span className="dictation-dot" aria-hidden="true" />
          <span className="dictation-label">Listening…</span>
          <span className="dictation-interim">{dictation.interim}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={dictation.stop}>
            Stop
          </button>
        </div>
      )}

      <div className={`doc-body preview-${preview}`}>
        <div className="doc-editor-col">
          <Editor
            ref={editorRef}
            text={text}
            onLocalTextChange={onLocalTextChange}
            remoteCursors={remoteCursors}
            onCursorChange={onCursorChange}
            onCaretChange={setCaret}
            onKeyCommand={handleKeyCommand}
            onHistoryBoundary={onHistoryBoundary}
            onNativeHistory={handleNativeHistory}
            wrap={editorPrefs.wrap}
            lineNumbers={editorPrefs.lineNumbers}
            showMarks={Boolean(editorPrefs.showMarks)}
            spellcheck={Boolean(editorPrefs.spellcheck)}
            fontFamily={(FONTS[editorPrefs.font] || FONTS.mono).css}
            fontSize={Number(editorPrefs.fontSize) || 13.5}
            highlights={matches}
            activeHighlight={current}
          />
        </div>
        {preview !== 'off' && <MarkdownPreview text={text} />}
      </div>

      <footer className="statusbar">
        <span>
          Ln {caret.line}, Col {caret.col + 1}
          {caret.selected > 0 && ` · ${caret.selected} selected`}
        </span>
        <span className="statusbar-hide-sm">{stats.lines.toLocaleString()} lines</span>
        {pendingCount > 0 && (
          <span data-tip="Edits from others waiting for earlier edits to arrive">
            {pendingCount} pending
          </span>
        )}
        {notice && (
          <span className="statusbar-notice" role="status">
            {notice}
          </span>
        )}
        <span className="statusbar-spacer" />
        <span className={`statusbar-sync sync-${connectionStatus}`}>
          <span className="sync-dot" aria-hidden="true" />
          {syncText}
        </span>
      </footer>
    </main>
  );
}
