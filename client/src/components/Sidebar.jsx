// client/src/components/Sidebar.jsx
// Left navigation for the open room: the room's name (rename in place), search,
// its documents, the add (new / upload) menu, per-document menus and joining
// another room.
import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  FileText,
  FilePlus2,
  Upload,
  Loader2,
  MoreHorizontal,
  Pencil,
  Link2,
  Hash,
  X,
  LogIn,
} from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from './Menu';
import { TitleInput } from './Primitives';
import { ACCEPTED_HINT } from '../lib/fileImport';

function DocItem({
  doc,
  isActive,
  onSelect,
  onRename,
  onCopyLink,
  onCopyId,
  onRemove,
  canRemove,
}) {
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const title = doc.title || 'Untitled';

  return (
    <li
      className={`doc-item ${isActive ? 'is-active' : ''} ${menuOpen ? 'menu-open' : ''}`}
      data-doc-id={doc.id}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
    >
      {renaming ? (
        <div className="doc-item-row">
          <FileText size={15} strokeWidth={1.75} className="doc-item-icon" />
          <TitleInput
            className="doc-item-rename"
            value={title}
            label={`Rename ${title}`}
            autoFocus
            onCommit={(next) => onRename(doc.id, next)}
            onDone={() => setRenaming(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          className="doc-item-row"
          onClick={() => onSelect(doc.id)}
          aria-current={isActive ? 'page' : undefined}
          title={`${title} · ${doc.id}`}
        >
          <FileText size={15} strokeWidth={1.75} className="doc-item-icon" />
          <span className="doc-item-title">{title}</span>
        </button>
      )}
      {!renaming && (
        <Menu
          label={`Actions for ${title}`}
          trigger={<MoreHorizontal size={15} />}
          triggerClassName="icon-btn icon-btn-sm doc-item-more"
          open={menuOpen}
          onOpenChange={setMenuOpen}
        >
          <MenuItem icon={<Pencil size={14} />} onClick={() => setRenaming(true)}>
            Rename
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Link2 size={14} />} onClick={() => onCopyLink(doc.id)}>
            Copy link to this document
          </MenuItem>
          <MenuItem icon={<Hash size={14} />} onClick={() => onCopyId()}>
            Copy room ID
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<X size={14} />}
            danger
            disabled={!canRemove}
            hint="For everyone in the room"
            onClick={() => onRemove(doc.id)}
          >
            Remove from room
          </MenuItem>
        </Menu>
      )}
    </li>
  );
}

function Section({ title, count, children, action }) {
  return (
    <section className="nav-section">
      <div className="nav-section-header">
        <h2 className="nav-section-title">
          {title}
          {count != null && <span className="nav-section-count">{count}</span>}
        </h2>
        {action}
      </div>
      <ul className="doc-list">{children}</ul>
    </section>
  );
}

export function Sidebar({
  roomId,
  roomName,
  onRenameRoom,
  documents,
  activeDocId,
  onSelectDoc,
  onCreateDoc,
  onUploadDoc,
  uploadingName = null,
  onJoinRoom,
  onRenameDoc,
  onRemoveDoc,
  onCopyLink,
  onCopyId,
  isOpen,
  isDrawer,
  onClose,
}) {
  const [query, setQuery] = useState('');
  const [showJoin, setShowJoin] = useState(false);
  const [joinId, setJoinId] = useState('');
  const fileInputRef = useRef(null);

  const q = query.trim().toLowerCase();
  const results = useMemo(
    () =>
      q
        ? documents.filter(
            (d) => (d.title || '').toLowerCase().includes(q) || d.id.toLowerCase().includes(q)
          )
        : null,
    [documents, q]
  );

  const afterNavigate = () => {
    if (isDrawer && onClose) onClose();
  };

  const itemProps = (doc) => ({
    doc,
    isActive: doc.id === activeDocId,
    onSelect: (id) => {
      onSelectDoc(id);
      afterNavigate();
    },
    onRename: onRenameDoc,
    onCopyLink,
    onCopyId,
    onRemove: onRemoveDoc,
    canRemove: documents.length > 1,
  });

  const handleFileChosen = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // allow choosing the same file again later
    if (file && onUploadDoc) onUploadDoc(file);
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    if (!joinId.trim()) return;
    onJoinRoom(joinId.trim());
    setJoinId('');
    setShowJoin(false);
    afterNavigate();
  };

  const addMenu = (
    <Menu
      label="Add document"
      trigger={<Plus size={15} strokeWidth={2} />}
      triggerClassName="icon-btn icon-btn-sm"
      triggerProps={{ 'data-tip': 'New or upload' }}
    >
      <MenuItem
        icon={<FilePlus2 size={15} />}
        hint="Start from a blank page"
        onClick={() => {
          onCreateDoc();
          afterNavigate();
        }}
      >
        New document
      </MenuItem>
      <MenuItem
        icon={<Upload size={15} />}
        hint={ACCEPTED_HINT}
        onClick={() => fileInputRef.current && fileInputRef.current.click()}
      >
        Upload a file
      </MenuItem>
    </Menu>
  );

  return (
    <aside
      className={`sidebar sidebar-left ${isOpen ? 'is-open' : 'is-closed'} ${isDrawer ? 'is-drawer' : ''}`}
      aria-label="Room documents"
      aria-hidden={!isOpen || undefined}
      inert={!isOpen ? '' : undefined}
    >
      <div className="sidebar-inner">
        <div className="workspace">
          <span className="workspace-mark" aria-hidden="true">
            {(roomName || 'R').trim().charAt(0).toUpperCase() || 'R'}
          </span>
          <div className="workspace-text">
            <TitleInput className="workspace-name workspace-rename" value={roomName} onCommit={onRenameRoom} label="Room name" />
            <span className="workspace-meta" title={`Room ID: ${roomId}`}>
              <span className="workspace-count">
                {documents.length === 0
                  ? 'No documents yet'
                  : `${documents.length} document${documents.length === 1 ? '' : 's'}`}
              </span>
              <span className="workspace-sep" aria-hidden="true">
                ·
              </span>
              <span className="workspace-id">{roomId}</span>
            </span>
          </div>
          {isDrawer && (
            <button type="button" className="icon-btn icon-btn-sm" onClick={onClose} aria-label="Close documents sidebar">
              <X size={16} />
            </button>
          )}
        </div>

        {documents.length > 0 && (
          <div className="sidebar-actions">
            <label className="search">
              <Search size={14} className="search-icon" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search documents"
                aria-label="Search documents"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuery('');
                }}
              />
            </label>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          hidden
          onChange={handleFileChosen}
          aria-label="Upload a file as a new document"
        />

        {uploadingName && (
          <div className="upload-status" role="status">
            <Loader2 size={14} className="spin" />
            <span>Importing {uploadingName}…</span>
          </div>
        )}

        <div className="sidebar-scroll">
          {results ? (
            <Section title="Results" count={results.length}>
              {results.length === 0 ? (
                <li className="nav-empty">No documents match “{query.trim()}”.</li>
              ) : (
                results.map((d) => <DocItem key={d.id} {...itemProps(d)} />)
              )}
            </Section>
          ) : (
            <Section title="Documents in this room" count={documents.length} action={addMenu}>
              {documents.length === 0 ? (
                <li className="nav-empty nav-empty-room">
                  <span>No documents in this room yet.</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-block"
                    onClick={() => {
                      onCreateDoc();
                      afterNavigate();
                    }}
                  >
                    <FilePlus2 size={14} strokeWidth={1.9} />
                    New document
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-block"
                    onClick={() => fileInputRef.current && fileInputRef.current.click()}
                    disabled={!!uploadingName}
                  >
                    <Upload size={14} strokeWidth={1.9} />
                    Upload a file
                  </button>
                </li>
              ) : (
                documents.map((d) => <DocItem key={d.id} {...itemProps(d)} />)
              )}
            </Section>
          )}
        </div>

        <div className="sidebar-footer">
          {showJoin ? (
            <form className="join-form" onSubmit={handleJoinSubmit}>
              <input
                type="text"
                className="field"
                placeholder="Room ID"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value)}
                autoFocus
                aria-label="Enter Room ID to join"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setShowJoin(false);
                }}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Join
              </button>
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => setShowJoin(false)} aria-label="Cancel joining">
                <X size={14} />
              </button>
            </form>
          ) : (
            <button type="button" className="btn btn-ghost btn-block" onClick={() => setShowJoin(true)}>
              <LogIn size={15} strokeWidth={1.75} />
              <span>Join another room</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
