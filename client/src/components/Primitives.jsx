// client/src/components/Primitives.jsx
// Small shared pieces: avatars, the rename-in-place title field.
import React, { useEffect, useRef, useState } from 'react';
import { initials } from '../lib/prefs';

export function Avatar({ name, color, size = 'md', ring = false, title }) {
  return (
    <span
      className={`avatar avatar-${size} ${ring ? 'avatar-ring' : ''}`}
      style={{ '--avatar-color': color || 'var(--accent)' }}
      title={title ?? name}
      aria-hidden={title === '' ? true : undefined}
    >
      {initials(name)}
    </span>
  );
}

// Stack of avatars with a "+N" overflow chip.
export function AvatarStack({ people, max = 4, onClick, label }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <button type="button" className="avatar-stack" onClick={onClick} aria-label={label} data-tip={label}>
      {shown.map((p) => (
        <Avatar key={p.key} name={p.name} color={p.color} size="sm" ring title="" />
      ))}
      {extra > 0 && <span className="avatar avatar-sm avatar-ring avatar-more">+{extra}</span>}
    </button>
  );
}

// A text field that edits a title: commits on Enter or blur, Escape reverts.
// Empty titles are not committed (the old title comes back).
export function TitleInput({ value, onCommit, className = '', label = 'Document title', autoFocus = false, onDone }) {
  const [draft, setDraft] = useState(value);
  const editingRef = useRef(false);
  const inputRef = useRef(null);

  // Follow outside changes (another document selected, server title) while not editing
  useEffect(() => {
    if (!editingRef.current) setDraft(value);
  }, [value]);

  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [autoFocus]);

  const commit = () => {
    editingRef.current = false;
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onCommit(trimmed);
    else setDraft(value);
    if (onDone) onDone();
  };

  return (
    <input
      ref={inputRef}
      type="text"
      className={className}
      value={draft}
      maxLength={120}
      aria-label={label}
      placeholder="Untitled"
      spellCheck={false}
      onFocus={() => {
        editingRef.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          editingRef.current = false;
          setDraft(value);
          // blur after the revert so commit() sees the old value
          requestAnimationFrame(() => inputRef.current && inputRef.current.blur());
        }
      }}
    />
  );
}
