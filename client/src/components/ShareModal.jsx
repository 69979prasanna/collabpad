// client/src/components/ShareModal.jsx
// Share dialog: invite link and room ID. Focus is trapped inside while open,
// Escape closes it, and focus returns to whatever opened it.
import React, { useEffect, useRef, useState } from 'react';
import { X, Copy, Check, Link2 } from 'lucide-react';
import { Avatar } from './Primitives';

export function inviteUrlFor(roomId, docId = null) {
  const doc = docId && docId !== roomId ? `&doc=${encodeURIComponent(docId)}` : '';
  return `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomId)}${doc}`;
}

function CopyField({ label, value, onCopy, primary = false }) {
  const [copied, setCopied] = useState(false);
  const id = `copy-${label.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div className="field-group">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="copy-row">
        <input id={id} className="field" value={value} readOnly onFocus={(e) => e.target.select()} />
        <button
          type="button"
          className={`btn ${primary ? 'btn-primary' : 'btn-secondary'}`}
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={async () => {
            if (await onCopy(value)) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
    </div>
  );
}

export function ShareModal({ docId, docTitle, people = [], onCopy, onClose }) {
  const cardRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    const card = cardRef.current;
    const focusables = () =>
      Array.from(card.querySelectorAll('button, input, [href], [tabindex]:not([tabindex="-1"])')).filter(
        (el) => !el.disabled
      );
    const first = card.querySelector('input');
    if (first) first.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab') {
        const list = focusables();
        if (!list.length) return;
        const firstEl = list[0];
        const lastEl = list[list.length - 1];
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (opener && opener.focus) opener.focus();
    };
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        ref={cardRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        aria-describedby="share-desc"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 id="share-title" className="modal-title">
              Share “{docTitle}”
            </h2>
            <p id="share-desc" className="modal-desc">
              Anyone with the link can open this room and edit its documents with you in real time.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <CopyField label="Invite link" value={inviteUrlFor(docId)} onCopy={onCopy} primary />
          <CopyField label="Room ID" value={docId} onCopy={onCopy} />

          {people.length > 0 && (
            <div className="share-people">
              <span className="field-label">In this document now</span>
              <ul>
                {people.map((p) => (
                  <li key={p.key}>
                    <Avatar name={p.name} color={p.color} size="sm" />
                    <span>{p.name}</span>
                    {p.self && <span className="person-you">You</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="modal-note">
            <Link2 size={14} aria-hidden="true" />
            <span>There are no accounts yet, so the link is the only key. Share it only with people you trust.</span>
          </p>
        </div>
      </div>
    </div>
  );
}
