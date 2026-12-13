// client/src/components/FindBar.jsx
// Find and replace for the open document. Matching runs on the live text, so
// the count follows edits from everyone in the room.
import React, { useEffect, useRef } from 'react';
import { ChevronUp, ChevronDown, X, CaseSensitive, WholeWord, Search } from 'lucide-react';

const ICON = { size: 15, strokeWidth: 1.75 };

export function FindBar({
  showReplace,
  focusToken,
  query,
  onQuery,
  replacement,
  onReplacement,
  matchCase,
  onMatchCase,
  wholeWord,
  onWholeWord,
  count,
  current,
  onNext,
  onPrev,
  onReplace,
  onReplaceAll,
  onToggleReplace,
  onClose,
  message,
}) {
  const findRef = useRef(null);
  const replaceRef = useRef(null);

  // Focus (and select) the right field each time the bar is summoned
  useEffect(() => {
    const el = focusToken.field === 'replace' && replaceRef.current ? replaceRef.current : findRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [focusToken]);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter' && e.target === findRef.current) {
      e.preventDefault();
      if (e.shiftKey) onPrev();
      else onNext();
    } else if (e.key === 'Enter' && e.target === replaceRef.current) {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && e.altKey) onReplaceAll();
      else onReplace();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'f' || e.key === 'h')) {
      e.preventDefault();
      if (e.key === 'h' && !showReplace) onToggleReplace();
      findRef.current?.select();
    }
  };

  const status = !query ? '' : count === 0 ? 'No results' : `${current + 1} of ${count.toLocaleString()}`;

  return (
    <div className="findbar" role="search" aria-label="Find and replace" onKeyDown={onKeyDown}>
      <div className="findbar-row">
        <button
          type="button"
          className="icon-btn icon-btn-sm findbar-expand"
          aria-label={showReplace ? 'Hide replace' : 'Show replace'}
          aria-expanded={showReplace}
          data-tip={showReplace ? 'Hide replace' : 'Replace'}
          onClick={onToggleReplace}
        >
          <ChevronDown size={14} strokeWidth={1.75} className={showReplace ? '' : 'is-collapsed'} />
        </button>
        <div className="findbar-field">
          <Search size={14} strokeWidth={1.75} aria-hidden="true" />
          <input
            ref={findRef}
            type="text"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Find in document"
            aria-label="Find in document"
            spellCheck={false}
          />
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            aria-label="Match case"
            aria-pressed={matchCase}
            data-tip="Match case"
            onClick={() => onMatchCase(!matchCase)}
          >
            <CaseSensitive {...ICON} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            aria-label="Whole words only"
            aria-pressed={wholeWord}
            data-tip="Whole words only"
            onClick={() => onWholeWord(!wholeWord)}
          >
            <WholeWord {...ICON} />
          </button>
        </div>
        <span className="findbar-count" role="status" aria-live="polite">
          {status}
        </span>
        <button
          type="button"
          className="icon-btn icon-btn-sm"
          aria-label="Previous match"
          data-tip="Previous (Shift+Enter)"
          disabled={!count}
          onClick={onPrev}
        >
          <ChevronUp {...ICON} />
        </button>
        <button
          type="button"
          className="icon-btn icon-btn-sm"
          aria-label="Next match"
          data-tip="Next (Enter)"
          disabled={!count}
          onClick={onNext}
        >
          <ChevronDown {...ICON} />
        </button>
        <button type="button" className="icon-btn icon-btn-sm" aria-label="Close find" data-tip="Close (Esc)" onClick={onClose}>
          <X {...ICON} />
        </button>
      </div>
      {showReplace && (
        <div className="findbar-row findbar-replace">
          <div className="findbar-field">
            <input
              ref={replaceRef}
              type="text"
              value={replacement}
              onChange={(e) => onReplacement(e.target.value)}
              placeholder="Replace with"
              aria-label="Replace with"
              spellCheck={false}
            />
          </div>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!count} onClick={onReplace}>
            Replace
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!count} onClick={onReplaceAll}>
            Replace all
          </button>
          {message && <span className="findbar-message">{message}</span>}
        </div>
      )}
    </div>
  );
}
