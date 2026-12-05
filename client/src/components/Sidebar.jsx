// client/src/components/Sidebar.jsx
import React, { useEffect, useRef, useState } from 'react';
import { Plus, FolderGit2, FileText, FilePlus2, LogIn, Upload, X, Loader2 } from 'lucide-react';
import { tiltHandlers } from '../hooks/tilt';
import { ACCEPTED_HINT } from '../lib/fileImport';

export function Sidebar({
  documents,
  activeDocId,
  onSelectDoc,
  onCreateDoc,
  onUploadDoc,
  uploadingName = null,
  onJoinRoom,
  isOpen = true,
  onClose,
}) {
  const [showJoinInput, setShowJoinInput] = useState(false);
  const [joinInputId, setJoinInputId] = useState('');
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const addMenuRef = useRef(null);
  const fileInputRef = useRef(null);

  // Close the + menu on an outside click or Escape
  useEffect(() => {
    if (!isAddMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target)) setIsAddMenuOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setIsAddMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isAddMenuOpen]);

  const handleNewDocument = () => {
    setIsAddMenuOpen(false);
    onCreateDoc();
  };

  const handleChooseFile = () => {
    setIsAddMenuOpen(false);
    if (fileInputRef.current) fileInputRef.current.click();
  };

  const handleFileChosen = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // allow choosing the same file again later
    if (file && onUploadDoc) {
      onUploadDoc(file);
    }
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    if (joinInputId.trim()) {
      onJoinRoom(joinInputId.trim());
      setJoinInputId('');
      setShowJoinInput(false);
      if (onClose) onClose();
    }
  };

  const handleItemClick = (docId) => {
    onSelectDoc(docId);
    if (onClose) onClose();
  };

  return (
    <aside
      className={`left-sidebar ${!isOpen ? 'collapsed' : ''}`}
      aria-label="Workspace and document navigation"
    >
      {/* Drawer Header (Visible on tablet & mobile) */}
      <div className="drawer-header">
        <h3>
          <FolderGit2 size={16} color="var(--accent-primary)" />
          <span>Workspaces</span>
        </h3>
        {onClose && (
          <button
            className="btn btn-ghost btn-icon-only"
            onClick={onClose}
            title="Close navigation"
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        )}
      </div>

      {/* Workspaces Section */}
      <div className="sidebar-section-header">
        <span>Workspaces</span>
      </div>
      <div style={{ padding: '0 8px 8px' }}>
        <div className="sidebar-item active" style={{ borderLeft: 'none' }}>
          <div className="sidebar-item-content">
            <FolderGit2 size={15} color="var(--accent-primary)" />
            <span className="sidebar-item-title" style={{ fontWeight: 600 }}>
              Default Workspace
            </span>
          </div>
        </div>
      </div>

      {/* Documents Section */}
      <div className="sidebar-section-header">
        <span>Shared Documents ({documents.length})</span>
        <div className="add-menu-anchor" ref={addMenuRef}>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setIsAddMenuOpen((open) => !open)}
            title="New or uploaded document"
            aria-label="Add document"
            aria-haspopup="menu"
            aria-expanded={isAddMenuOpen}
          >
            <Plus size={15} />
          </button>
          {isAddMenuOpen && (
            <div className="add-menu" role="menu" aria-label="Add document">
              <button type="button" role="menuitem" className="add-menu-item" onClick={handleNewDocument} autoFocus>
                <FilePlus2 size={16} />
                <span className="add-menu-text">
                  <span className="add-menu-label">New document</span>
                  <span className="add-menu-hint">Start from a blank page</span>
                </span>
              </button>
              <button type="button" role="menuitem" className="add-menu-item" onClick={handleChooseFile}>
                <Upload size={16} />
                <span className="add-menu-text">
                  <span className="add-menu-label">Upload a file</span>
                  <span className="add-menu-hint">{ACCEPTED_HINT}</span>
                </span>
              </button>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            hidden
            onChange={handleFileChosen}
            aria-label="Upload a file as a new document"
          />
        </div>
      </div>

      {uploadingName && (
        <div className="upload-status" role="status">
          <Loader2 size={14} className="spin" />
          <span>Importing {uploadingName}…</span>
        </div>
      )}

      <ul className="sidebar-list">
        {documents.map((doc) => {
          const isActive = doc.id === activeDocId;
          const displayTitle = doc.title || `Room #${doc.id}`;
          return (
            <li
              key={doc.id}
              className={`sidebar-item tilt ${isActive ? 'active' : ''}`}
              onClick={() => handleItemClick(doc.id)}
              {...tiltHandlers}
              title={`${displayTitle} (#${doc.id})`}
            >
              <div className="sidebar-item-content">
                <FileText
                  size={14}
                  color={isActive ? 'var(--accent-primary)' : 'var(--text-muted)'}
                />
                <span className="sidebar-item-title">{displayTitle}</span>
              </div>
              <span className="sidebar-item-tag">#{doc.id}</span>
            </li>
          );
        })}
      </ul>

      {/* Join Room Section in footer */}
      <div className="sidebar-footer">
        {showJoinInput ? (
          <form
            onSubmit={handleJoinSubmit}
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div style={{ display: 'flex', gap: 4 }}>
              <input
                type="text"
                className="input-field"
                style={{ padding: '5px 8px', fontSize: '0.82rem', flex: 1, minWidth: 0 }}
                placeholder="Enter Room ID"
                value={joinInputId}
                onChange={(e) => setJoinInputId(e.target.value)}
                autoFocus
                aria-label="Enter Room ID to join"
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Join
              </button>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowJoinInput(false)}
              style={{ fontSize: '0.74rem' }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <button
            className="btn btn-secondary btn-sm"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => setShowJoinInput(true)}
          >
            <LogIn size={14} />
            <span>Join Existing Room</span>
          </button>
        )}
      </div>
    </aside>
  );
}
