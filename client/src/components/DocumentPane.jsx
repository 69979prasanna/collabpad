// client/src/components/DocumentPane.jsx
// The central column: document header (title, room, view options), the editor,
// and a status bar with caret position, size and sync state.
import React, { useMemo, useState } from 'react';
import { WrapText, ListOrdered, Download, Copy, Check } from 'lucide-react';
import { Editor } from './Editor';
import { TitleInput } from './Primitives';

function downloadName(title) {
  const clean = (title || 'document').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim() || 'document';
  return /\.[A-Za-z0-9]{1,8}$/.test(clean) ? clean : `${clean}.txt`;
}

export function DocumentPane({
  docId,
  docTitle,
  onRenameDoc,
  text,
  onLocalTextChange,
  remoteCursors,
  onCursorChange,
  connectionStatus,
  queuedCount,
  pendingCount,
  editorPrefs,
  onEditorPrefs,
  onCopyId,
}) {
  const [caret, setCaret] = useState({ line: 1, col: 0, selected: 0 });
  const [copied, setCopied] = useState(false);

  const stats = useMemo(() => {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return { chars: text.length, words, lines: text ? text.split('\n').length : 1 };
  }, [text]);

  const handleDownload = () => {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName(docTitle);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopyId = async () => {
    const ok = await onCopyId(docId);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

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
        <div className="doc-tools" role="toolbar" aria-label="View options">
          <button
            type="button"
            className={`icon-btn ${editorPrefs.wrap ? 'is-active' : ''}`}
            aria-pressed={editorPrefs.wrap}
            aria-label="Wrap long lines"
            data-tip="Wrap long lines"
            onClick={() => onEditorPrefs({ wrap: !editorPrefs.wrap })}
          >
            <WrapText size={16} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className={`icon-btn ${editorPrefs.lineNumbers ? 'is-active' : ''}`}
            aria-pressed={editorPrefs.lineNumbers}
            aria-label="Show line numbers"
            data-tip="Line numbers"
            onClick={() => onEditorPrefs({ lineNumbers: !editorPrefs.lineNumbers })}
          >
            <ListOrdered size={16} strokeWidth={1.75} />
          </button>
          <span className="tool-sep" aria-hidden="true" />
          <button
            type="button"
            className="icon-btn"
            aria-label="Download as a file"
            data-tip="Download"
            onClick={handleDownload}
          >
            <Download size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <Editor
        text={text}
        onLocalTextChange={onLocalTextChange}
        remoteCursors={remoteCursors}
        onCursorChange={onCursorChange}
        onCaretChange={setCaret}
        wrap={editorPrefs.wrap}
        lineNumbers={editorPrefs.lineNumbers}
      />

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
        <span className="statusbar-spacer" />
        <span className={`statusbar-sync sync-${connectionStatus}`}>
          <span className="sync-dot" aria-hidden="true" />
          {syncText}
        </span>
      </footer>
    </main>
  );
}
