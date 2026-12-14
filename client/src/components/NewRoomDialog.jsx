// client/src/components/NewRoomDialog.jsx
// "New room": asks for the room's name and id, then creates it on the server.
// The editor opens only once the server has made the room (an id that is
// already taken is reported here instead).
import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ROOM_ID, newRoomId } from '../lib/rooms';

export function NewRoomDialog({ onCreate, onClose }) {
  const [name, setName] = useState('');
  const [roomId, setRoomId] = useState(newRoomId);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const cardRef = useRef(null);

  // Focus the name, keep Tab inside the dialog, Escape cancels
  useEffect(() => {
    const opener = document.activeElement;
    const card = cardRef.current;
    card.querySelector('input').focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab') {
        const list = Array.from(card.querySelectorAll('button, input')).filter((el) => !el.disabled);
        const first = list[0];
        const last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (opener && opener.focus) opener.focus();
    };
  }, [onClose]);

  const cleanName = name.trim();
  const cleanId = roomId.trim();
  const idProblem = cleanId && !ROOM_ID.test(cleanId) ? 'Use 1-64 letters, digits, "-" or "_".' : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!cleanName) {
      setError('Give the room a name.');
      return;
    }
    if (!cleanId || idProblem) {
      setError(idProblem || 'Give the room an id.');
      return;
    }
    setBusy(true);
    setError(null);
    const problem = await onCreate({ name: cleanName, roomId: cleanId });
    // On success the dialog closes as the editor opens
    if (problem) {
      setError(problem);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        ref={cardRef}
        className="modal new-room"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-room-title"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-header">
          <div>
            <h2 id="new-room-title" className="modal-title">
              New room
            </h2>
            <p className="modal-desc">A room holds documents you edit together. Share its id or link to invite people.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body new-room-body">
          <label className="new-room-field">
            <span className="new-room-label">Room name</span>
            <input
              className="field"
              aria-label="Room name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              maxLength={80}
              placeholder="e.g. Sprint notes"
            />
          </label>
          <label className="new-room-field">
            <span className="new-room-label">Room ID</span>
            <input
              className="field new-room-id"
              aria-label="Room ID"
              value={roomId}
              onChange={(e) => {
                setRoomId(e.target.value);
                setError(null);
              }}
              maxLength={64}
              spellCheck={false}
              aria-invalid={!!idProblem}
            />
            <span className={`new-room-hint ${idProblem ? 'is-error' : ''}`}>
              {idProblem || 'People join with this id. Letters, digits, "-" and "_".'}
            </span>
          </label>

          {error && (
            <p className="new-room-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}
