// client/src/App.jsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { CollaboratorsPanel } from './components/CollaboratorsPanel';
import { DocumentPane } from './components/DocumentPane';
import { ShareModal, inviteUrlFor } from './components/ShareModal';
import { useCollabSocket } from './hooks/useCollabSocket';
import { useTheme } from './lib/theme';
import { usePersistentPrefs } from './lib/prefs';
import { EngineBridge } from './engine/engineBridge';
import { importFile, ImportError } from './lib/fileImport';
import { applySplices, UndoHistory } from './lib/localEdits';
import { Dashboard, SECTIONS } from './components/Dashboard';
import { COLLAB_COLORS } from './hooks/useCollabSocket';
import {
  DEFAULT_DOCUMENTS,
  ROOM_ID,
  STORAGE_KEY,
  loadSavedDocuments,
  readSavedDocuments,
  saveDocuments,
  newRoomId,
  updateRoom,
} from './lib/rooms';

const SERVER_URL = import.meta.env.VITE_WS_URL || 'ws://127.0.0.1:8080';

// Provisional siteId for this tab. The server assigns the authoritative,
// collision-free id on join (see onSiteIdAssigned), which is then remembered here.
function getOrCreateSiteId() {
  const stored = sessionStorage.getItem('collabpad_site_id');
  if (stored) return parseInt(stored, 10);
  const newId = Math.floor(Math.random() * 899) + 100; // e.g., 100-999
  sessionStorage.setItem('collabpad_site_id', newId.toString());
  return newId;
}

const DEFAULT_ROOM = 'demo';

function getRoomFromUrl() {
  try {
    const room = new URLSearchParams(window.location.search).get('room');
    return room && room.trim() ? room.trim() : null;
  } catch (e) {
    return null;
  }
}

function getInitialRoom() {
  const room = getRoomFromUrl();
  return room && ROOM_ID.test(room) ? room : DEFAULT_ROOM;
}

function setRoomInUrl(docId) {
  try {
    const url = new URL(window.location);
    url.searchParams.set('room', docId);
    window.history.pushState({}, '', url);
  } catch (e) {}
}

function clearRoomFromUrl() {
  try {
    const url = new URL(window.location);
    url.searchParams.delete('room');
    window.history.pushState({}, '', url);
  } catch (e) {}
}

// Below these widths a sidebar becomes an overlay drawer instead of a column.
const LEFT_DRAWER_BELOW = 900;
const RIGHT_DRAWER_BELOW = 1100;

function useViewportWidth() {
  const [width, setWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

// The editor for one room at a time. `start` is what the home screen asked
// for when it opened the editor: { kind: 'create', id } for a new empty room,
// or { kind: 'upload', id, text, title } for a room made from a file.
function EditorApp({ onHome, start, themePreference, setThemePreference }) {
  const [siteId, setSiteId] = useState(getOrCreateSiteId);
  const userName = `Engineer-${siteId}`;
  const siteIdRef = useRef(siteId);
  siteIdRef.current = siteId;
  const [activeDocId, setActiveDocId] = useState(getInitialRoom);
  const [persistenceError, setPersistenceError] = useState(null);
  const [roomError, setRoomError] = useState(() => {
    const requested = getRoomFromUrl();
    return requested && !ROOM_ID.test(requested)
      ? `"${requested}" is not a valid room id, so you are in "${DEFAULT_ROOM}" instead.`
      : null;
  });
  // Rooms this tab may create on join: ones it just made, and the built-in
  // starter rooms. Every other room must already exist on the server (#44).
  const roomsToCreateRef = useRef(
    new Set([...DEFAULT_DOCUMENTS.map((d) => d.id), ...(start ? [start.id] : [])])
  );
  // Last room the server confirmed, to fall back to when a join is refused.
  const lastJoinedRef = useRef(null);
  // Uploaded files waiting to become rooms: docId -> { text, title }.
  const uploadsRef = useRef(
    new Map(start && start.kind === 'upload' ? [[start.id, { text: start.text, title: start.title }]] : [])
  );
  const [uploadingName, setUploadingName] = useState(null);

  const [documents, setDocuments] = useState(loadSavedDocuments);
  // The room list is shared by every tab of this browser. Each change starts
  // from the stored list (another tab may have added a room since this one
  // read it), and changes made in other tabs are picked up as they happen.
  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const latestDocuments = useCallback(() => readSavedDocuments() || documentsRef.current, []);
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY || e.key === null) setDocuments(loadSavedDocuments());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [text, setText] = useState('');
  // Programming-language type of an uploaded file, as decided by the server
  const [fileType, setFileType] = useState('');
  const [pendingCount, setPendingCount] = useState(0);

  // Layout. Column sidebars remember their state; drawers (small screens)
  // always start closed so the editor comes first.
  const width = useViewportWidth();
  const leftIsDrawer = width < LEFT_DRAWER_BELOW;
  const rightIsDrawer = width < RIGHT_DRAWER_BELOW;
  const [layout, setLayout] = usePersistentPrefs('collabpad_layout', { left: true, right: true });
  const [drawer, setDrawer] = useState(null); // 'left' | 'right' | null
  const isLeftOpen = leftIsDrawer ? drawer === 'left' : layout.left;
  const isRightOpen = rightIsDrawer ? drawer === 'right' : layout.right;
  const [editorPrefs, setEditorPrefs] = usePersistentPrefs('collabpad_editor', {
    wrap: true,
    lineNumbers: true,
    font: 'mono',
    fontSize: 13.5,
    showMarks: false,
    spellcheck: false,
    preview: 'off',
  });

  const toggleLeft = useCallback(() => {
    if (leftIsDrawer) setDrawer((d) => (d === 'left' ? null : 'left'));
    else setLayout((l) => ({ left: !l.left }));
  }, [leftIsDrawer, setLayout]);
  const toggleRight = useCallback(() => {
    if (rightIsDrawer) setDrawer((d) => (d === 'right' ? null : 'right'));
    else setLayout((l) => ({ right: !l.right }));
  }, [rightIsDrawer, setLayout]);
  const closeDrawer = useCallback(() => setDrawer(null), []);

  // Drop a drawer that no longer applies after a resize
  useEffect(() => {
    if ((drawer === 'left' && !leftIsDrawer) || (drawer === 'right' && !rightIsDrawer)) setDrawer(null);
  }, [drawer, leftIsDrawer, rightIsDrawer]);

  // Ctrl/Cmd+B: documents sidebar. Ctrl/Cmd+.: people panel. Escape closes a drawer.
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleLeft();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        e.preventDefault();
        toggleRight();
      } else if (e.key === 'Escape' && drawer && !e.defaultPrevented) {
        setDrawer(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleLeft, toggleRight, drawer]);

  // Track a room in the documents list once the server has let us in
  const handleJoined = useCallback((docId, serverTitle) => {
    lastJoinedRef.current = docId;
    // A room this tab asked the server to create (new or uploaded), not one it joined
    const created = roomsToCreateRef.current.has(docId);
    roomsToCreateRef.current.delete(docId);
    uploadsRef.current.delete(docId);
    setDocuments((current) => {
      const prev = readSavedDocuments() || current;
      const now = Date.now();
      let updated;
      if (prev.some((d) => d.id === docId)) {
        // Opening a room takes it out of the trash
        updated = updateRoom(prev, docId, 'restore').map((d) => (d.id === docId ? { ...d, lastOpened: now } : d));
      } else {
        const title = serverTitle && serverTitle !== docId ? serverTitle : `Room #${docId}`;
        updated = [...prev, { id: docId, title, lastOpened: now, ...(created ? { createdAt: now } : {}) }];
      }
      saveDocuments(updated);
      return updated;
    });
  }, []);

  // The server refused the join: say why and go back to the last good room
  const handleJoinError = useCallback((err) => {
    const failedId = err.docId || activeDocId;
    roomsToCreateRef.current.delete(failedId);
    uploadsRef.current.delete(failedId);
    setRoomError(
      err.code === 'room_not_found'
        ? `Room "${failedId}" was not found. Check the id or ask for a new invite link.`
        : err.message || 'Could not join that room.'
    );
    const fallback = lastJoinedRef.current && lastJoinedRef.current !== failedId
      ? lastJoinedRef.current
      : DEFAULT_ROOM;
    if (fallback === DEFAULT_ROOM) roomsToCreateRef.current.add(DEFAULT_ROOM);
    if (fallback !== failedId) {
      setActiveDocId(fallback);
      setRoomInUrl(fallback);
    }
  }, [activeDocId]);

  // Reference to current CRDT engine
  const engineRef = useRef(null);
  const isRemoteUpdatingRef = useRef(false);

  // Initialize engine for active document
  useEffect(() => {
    const bridge = new EngineBridge(siteIdRef.current);
    engineRef.current = bridge;
    setText(bridge.getText());
    setFileType('');
    setPendingCount(bridge.sequence ? bridge.sequence.size() : 0);
    // siteId is read via ref: a server-assigned id is applied to the live engine
    // (handleSiteIdAssigned) instead of rebuilding it and losing loaded state.
  }, [activeDocId]);

  // Server assigned this tab a collision-free siteId on join
  const handleSiteIdAssigned = useCallback((newSiteId) => {
    try {
      sessionStorage.setItem('collabpad_site_id', String(newSiteId));
    } catch {
      // storage unavailable: the server will assign an id again next time
    }
    siteIdRef.current = newSiteId;
    if (engineRef.current) engineRef.current.setSiteId(newSiteId);
    setSiteId(newSiteId);
  }, []);

  // Handler for incoming remote operations
  const handleRemoteOp = useCallback((rawOp, remoteSiteId) => {
    if (!engineRef.current) return;

    isRemoteUpdatingRef.current = true;
    engineRef.current.applyOperation(rawOp);
    const newText = engineRef.current.getText();
    setText(newText);
    setPendingCount(engineRef.current.pendingOps ? engineRef.current.pendingOps.length : 0);
    isRemoteUpdatingRef.current = false;
  }, []);

  // Handler for initial or reconnection document snapshot synchronization
  const handleSync = useCallback(
    (snapshot) => {
      if (!engineRef.current || !snapshot) return;

      isRemoteUpdatingRef.current = true;
      engineRef.current.loadSnapshot(snapshot);
      const newText = engineRef.current.getText();
      setText(newText);
      setPendingCount(engineRef.current.pendingOps ? engineRef.current.pendingOps.length : 0);
      isRemoteUpdatingRef.current = false;

      // Synchronize snapshot title if authoritatively provided by server
      if (snapshot.title && snapshot.title.trim() && snapshot.title !== activeDocId) {
        setDocuments((current) => {
          const prev = readSavedDocuments() || current;
          const currentDoc = prev.find((d) => d.id === activeDocId);
          if (currentDoc && (currentDoc.title === activeDocId || !currentDoc.title.trim())) {
            const updated = prev.map((d) =>
              d.id === activeDocId ? { ...d, title: snapshot.title } : d
            );
            saveDocuments(updated);
            return updated;
          }
          return prev;
        });
      }
    },
    [activeDocId]
  );

  // WebSocket hook
  const {
    connectionStatus,
    collaborators,
    remoteCursors,
    activityFeed,
    queuedCount,
    userColor,
    sendOperation,
    sendCursor,
  } = useCollabSocket({
    // Overridable at build/dev time (e.g. the E2E tests point at their own server).
    serverUrl: SERVER_URL,
    docId: activeDocId,
    siteId,
    userName,
    onRemoteOp: handleRemoteOp,
    onSync: handleSync,
    onSiteIdAssigned: handleSiteIdAssigned,
    createRoom: roomsToCreateRef.current.has(activeDocId),
    createWith: uploadsRef.current.get(activeDocId) || null,
    onJoined: handleJoined,
    onJoinError: handleJoinError,
    // The server decides the original format from this name's extension
    fileName: documents.find((d) => d.id === activeDocId)?.title || '',
    onFileType: setFileType,
  });

  // Undo history of this user's own edits, per document
  const historyRef = useRef(new UndoHistory());
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const syncHistoryState = useCallback(() => {
    const h = historyRef.current;
    setHistoryState((prev) =>
      prev.canUndo === h.canUndo && prev.canRedo === h.canRedo ? prev : { canUndo: h.canUndo, canRedo: h.canRedo }
    );
  }, []);
  useEffect(() => {
    historyRef.current = new UndoHistory();
    syncHistoryState();
  }, [activeDocId, syncHistoryState]);

  // Apply local splices ({ from, to, insert } in current-text offsets) as RGA
  // operations, record them for undo, and show the result.
  const applyLocalEdits = useCallback(
    (splices, kind = 'other') => {
      if (isRemoteUpdatingRef.current || !engineRef.current || !splices.length) return;
      const undo = applySplices(engineRef.current, splices, sendOperation);
      historyRef.current.record(undo, kind);
      syncHistoryState();
      setText(engineRef.current.getText());
    },
    [sendOperation, syncHistoryState]
  );

  // Local text modification handler: converts textarea changes into one splice
  const handleLocalTextChange = useCallback(
    (newText) => {
      if (isRemoteUpdatingRef.current || !engineRef.current) return;

      const oldText = text;
      if (newText === oldText) return;

      // Common prefix and suffix; what lies between them changed
      let prefix = 0;
      while (
        prefix < oldText.length &&
        prefix < newText.length &&
        oldText[prefix] === newText[prefix]
      ) {
        prefix++;
      }
      let suffix = 0;
      while (
        suffix < oldText.length - prefix &&
        suffix < newText.length - prefix &&
        oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
      ) {
        suffix++;
      }

      const to = oldText.length - suffix;
      const insert = newText.substring(prefix, newText.length - suffix);
      const removed = to - prefix;
      const kind =
        removed === 0 && insert.length === 1 && insert !== '\n'
          ? 'char'
          : removed === 1 && insert.length === 0
          ? 'backspace'
          : 'other';
      applyLocalEdits([{ from: prefix, to, insert }], kind);
    },
    [text, applyLocalEdits]
  );

  // Undo / redo this user's own edits; returns the caret offset, or null
  const runHistory = useCallback(
    (direction) => {
      if (isRemoteUpdatingRef.current || !engineRef.current) return null;
      const h = historyRef.current;
      const result = direction === 'undo'
        ? h.undo(engineRef.current, sendOperation)
        : h.redo(engineRef.current, sendOperation);
      syncHistoryState();
      if (!result) return null;
      setText(engineRef.current.getText());
      return result.caret;
    },
    [sendOperation, syncHistoryState]
  );
  const handleUndo = useCallback(() => runHistory('undo'), [runHistory]);
  const handleRedo = useCallback(() => runHistory('redo'), [runHistory]);
  const handleHistoryBoundary = useCallback(() => historyRef.current.breakGroup(), []);

  // Active doc title
  const activeDoc = documents.find((d) => d.id === activeDocId) || {
    id: activeDocId,
    title: activeDocId,
  };

  // Replace the stored document list; on a storage failure keep the old one.
  const commitDocuments = useCallback((nextDocs, failMessage) => {
    if (!saveDocuments(nextDocs)) {
      setPersistenceError(failMessage);
      return false;
    }
    setPersistenceError(null);
    setDocuments(nextDocs);
    return true;
  }, []);

  const handleRenameDoc = useCallback(
    (docId, newTitle) => {
      const trimmed = (newTitle || '').trim();
      if (!trimmed) return;
      const docs = latestDocuments();
      const exists = docs.some((d) => d.id === docId);
      const nextDocs = exists
        ? docs.map((d) => (d.id === docId ? { ...d, title: trimmed } : d))
        : [...docs, { id: docId, title: trimmed }];
      commitDocuments(nextDocs, 'Failed to persist document rename to storage.');
    },
    [latestDocuments, commitDocuments]
  );

  const handleUpdateTitle = useCallback(
    (newTitle) => handleRenameDoc(activeDocId, newTitle),
    [handleRenameDoc, activeDocId]
  );

  const handleToggleStar = useCallback(
    (docId) => {
      const nextDocs = latestDocuments().map((d) => (d.id === docId ? { ...d, starred: !d.starred } : d));
      commitDocuments(nextDocs, 'Failed to save favorites to storage.');
    },
    [latestDocuments, commitDocuments]
  );

  // Remove a document from this device's list. The room stays on the server
  // and can be opened again from its link or ID.
  const handleRemoveDoc = useCallback(
    (docId) => {
      const nextDocs = latestDocuments().filter((d) => d.id !== docId);
      if (nextDocs.length === 0) return;
      if (!commitDocuments(nextDocs, 'Failed to update the document list in storage.')) return;
      if (docId === activeDocId) {
        setActiveDocId(nextDocs[0].id);
        setRoomInUrl(nextDocs[0].id);
      }
    },
    [latestDocuments, activeDocId, commitDocuments]
  );

  const handleCopyLink = useCallback((docId) => copyText(inviteUrlFor(docId)), []);
  const handleCopyId = useCallback((docId) => copyText(docId), []);

  const handleSelectDoc = useCallback((docId) => {
    setActiveDocId(docId);
    setRoomInUrl(docId);
  }, []);

  const handleCreateDoc = useCallback(() => {
    const newId = newRoomId();
    const newTitle = `New Document ${newId}`;
    const newDoc = { id: newId, title: newTitle, createdAt: Date.now() };
    const nextDocs = [...latestDocuments(), newDoc];

    const ok = saveDocuments(nextDocs);
    if (!ok) {
      setPersistenceError('Failed to persist newly created document to storage.');
      return;
    }
    setPersistenceError(null);
    setRoomError(null);
    setDocuments(nextDocs);
    roomsToCreateRef.current.add(newId);
    setActiveDocId(newId);
    setRoomInUrl(newId);
  }, [latestDocuments]);

  // Upload a file as a new document: read its text in the browser, then ask
  // the server to create a room holding it (one message, saved once).
  const handleUploadDoc = useCallback(async (file) => {
    setRoomError(null);
    setUploadingName(file.name);
    try {
      const { text, title } = await importFile(file);
      const newId = newRoomId();
      uploadsRef.current.set(newId, { text, title });
      roomsToCreateRef.current.add(newId);
      setActiveDocId(newId);
      setRoomInUrl(newId);
    } catch (err) {
      setRoomError(err instanceof ImportError ? err.message : `"${file.name}" could not be imported.`);
      if (!(err instanceof ImportError)) console.error('[Upload]', err);
    } finally {
      setUploadingName(null);
    }
  }, []);

  // Join an existing room. It is added to the list only once the server
  // confirms it exists (handleJoined); otherwise handleJoinError reports it.
  const handleJoinRoom = useCallback((roomId) => {
    const cleanId = (roomId || '').trim();
    if (!cleanId) return;
    if (!ROOM_ID.test(cleanId)) {
      setRoomError(`"${cleanId}" is not a valid room id. Use 1-64 letters, digits, "-" or "_".`);
      return;
    }
    setRoomError(null);
    setActiveDocId(cleanId);
    setRoomInUrl(cleanId);
  }, []);

  const people = [
    { key: `self-${siteId}`, name: userName, color: userColor, self: true },
    ...collaborators.map((c) => ({
      key: String(c.siteId),
      name: c.name || `User ${c.siteId}`,
      color: c.color,
    })),
  ];

  const banners = [
    persistenceError && { key: 'persist', text: persistenceError, dismiss: () => setPersistenceError(null) },
    roomError && { key: 'room', text: roomError, dismiss: () => setRoomError(null) },
  ].filter(Boolean);

  return (
    <div
      className={`app ${isLeftOpen && !leftIsDrawer ? 'has-left' : ''} ${
        isRightOpen && !rightIsDrawer ? 'has-right' : ''
      }`}
    >
      <TopBar
        onHome={onHome}
        docTitle={activeDoc.title}
        onRenameDoc={handleUpdateTitle}
        connectionStatus={connectionStatus}
        queuedCount={queuedCount}
        people={people}
        onOpenShare={() => setIsShareOpen(true)}
        themePreference={themePreference}
        onThemeChange={setThemePreference}
        isLeftOpen={isLeftOpen}
        onToggleLeft={toggleLeft}
        isRightOpen={isRightOpen}
        onToggleRight={toggleRight}
      />

      {banners.length > 0 && (
        <div className="banners">
          {banners.map((b) => (
            <div key={b.key} className="banner" role="alert">
              <span>{b.text}</span>
              <button type="button" className="icon-btn icon-btn-sm" onClick={b.dismiss} aria-label="Dismiss">
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="app-body">
        <Sidebar
          documents={documents.filter((d) => !d.trashed || d.id === activeDocId)}
          activeDocId={activeDocId}
          onSelectDoc={handleSelectDoc}
          onCreateDoc={handleCreateDoc}
          onUploadDoc={handleUploadDoc}
          uploadingName={uploadingName}
          onJoinRoom={handleJoinRoom}
          onRenameDoc={handleRenameDoc}
          onToggleStar={handleToggleStar}
          onRemoveDoc={handleRemoveDoc}
          onCopyLink={handleCopyLink}
          onCopyId={handleCopyId}
          isOpen={isLeftOpen}
          isDrawer={leftIsDrawer}
          onClose={leftIsDrawer ? closeDrawer : toggleLeft}
        />

        <DocumentPane
          docId={activeDocId}
          docTitle={activeDoc.title}
          fileType={fileType}
          onRenameDoc={handleUpdateTitle}
          text={text}
          onLocalTextChange={handleLocalTextChange}
          onEdit={applyLocalEdits}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onHistoryBoundary={handleHistoryBoundary}
          canUndo={historyState.canUndo}
          canRedo={historyState.canRedo}
          remoteCursors={remoteCursors}
          onCursorChange={sendCursor}
          connectionStatus={connectionStatus}
          queuedCount={queuedCount}
          pendingCount={engineRef.current ? engineRef.current.pendingOps.length : 0}
          editorPrefs={editorPrefs}
          onEditorPrefs={setEditorPrefs}
          onCopyId={handleCopyId}
        />

        <CollaboratorsPanel
          collaborators={collaborators}
          currentSiteId={siteId}
          currentUserName={userName}
          currentUserColor={userColor}
          activityFeed={activityFeed}
          isOpen={isRightOpen}
          isDrawer={rightIsDrawer}
          onClose={rightIsDrawer ? closeDrawer : toggleRight}
        />

        {drawer && <div className="scrim" onClick={closeDrawer} aria-hidden="true" />}
      </div>

      {isShareOpen && (
        <ShareModal
          docId={activeDocId}
          docTitle={activeDoc.title}
          people={people}
          onCopy={copyText}
          onClose={() => setIsShareOpen(false)}
        />
      )}
    </div>
  );
}

// Which screen to show: the home screen at "/", the editor at "/?room=<id>".
const viewFromUrl = () => (getRoomFromUrl() ? 'editor' : 'home');

// Home screen section from "/?view=all" (Home when absent or unknown)
function sectionFromUrl() {
  try {
    const v = new URLSearchParams(window.location.search).get('view');
    return v && v !== 'home' && Object.hasOwn(SECTIONS, v) ? v : 'home';
  } catch {
    return 'home';
  }
}

export default function App() {
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const [view, setView] = useState(viewFromUrl);
  // Bumped on every open from the home screen so the editor starts fresh
  const [editorKey, setEditorKey] = useState(0);
  const [start, setStart] = useState(null);
  const [homeError, setHomeError] = useState(null);
  const [uploadingName, setUploadingName] = useState(null);
  const [siteId] = useState(getOrCreateSiteId);
  const [section, setSection] = useState(sectionFromUrl);
  // This browser's rooms, as the home screen shows them
  const [homeDocs, setHomeDocs] = useState(loadSavedDocuments);

  // Back / forward between the home screen, its sections and a room
  useEffect(() => {
    const onPop = () => {
      setView(viewFromUrl());
      setSection(sectionFromUrl());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Re-read the list on coming home, and whenever another tab changes it
  useEffect(() => {
    if (view === 'home') setHomeDocs(loadSavedDocuments());
  }, [view]);
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY || e.key === null) setHomeDocs(loadSavedDocuments());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const showSection = useCallback((next) => {
    try {
      const url = new URL(window.location);
      url.searchParams.delete('room');
      if (next === 'home') url.searchParams.delete('view');
      else url.searchParams.set('view', next);
      window.history.pushState({}, '', url);
    } catch {
      // history unavailable: the section still changes
    }
    setSection(next);
  }, []);

  // Star, trash, restore or delete a room in this browser's list
  const handleRoomChange = useCallback((docId, change) => {
    const current = loadSavedDocuments();
    const next = updateRoom(current, docId, change);
    if (next === current) return;
    if (!saveDocuments(next)) {
      setHomeError('Could not update the room list on this browser.');
      return;
    }
    setHomeDocs(next);
  }, []);

  const openEditor = useCallback((docId, startWith = null) => {
    setRoomInUrl(docId);
    setStart(startWith);
    setHomeError(null);
    setEditorKey((k) => k + 1);
    setView('editor');
  }, []);

  const goHome = useCallback(() => {
    clearRoomFromUrl();
    setSection(sectionFromUrl());
    setView('home');
  }, []);

  // Record a new room in this browser's list before the editor creates it
  const addRoom = useCallback((doc) => {
    if (!saveDocuments([...loadSavedDocuments(), doc])) {
      setHomeError('Could not save the new room on this browser.');
      return false;
    }
    return true;
  }, []);

  const handleCreateRoom = useCallback(() => {
    const id = newRoomId();
    if (addRoom({ id, title: `New Document ${id}`, createdAt: Date.now() })) {
      openEditor(id, { kind: 'create', id });
    }
  }, [addRoom, openEditor]);

  const handleUploadRoom = useCallback(
    async (file) => {
      setHomeError(null);
      setUploadingName(file.name);
      try {
        const { text, title } = await importFile(file);
        const id = newRoomId();
        openEditor(id, { kind: 'upload', id, text, title });
      } catch (err) {
        setHomeError(err instanceof ImportError ? err.message : `"${file.name}" could not be imported.`);
        if (!(err instanceof ImportError)) console.error('[Upload]', err);
      } finally {
        setUploadingName(null);
      }
    },
    [openEditor]
  );

  if (view === 'home') {
    return (
      <Dashboard
        documents={homeDocs}
        section={section}
        onSection={showSection}
        onRoomChange={handleRoomChange}
        serverUrl={SERVER_URL}
        siteId={siteId}
        userName={`Engineer-${siteId}`}
        userColor={COLLAB_COLORS[(siteId || 1) % COLLAB_COLORS.length]}
        themePreference={themePreference}
        onThemeChange={setThemePreference}
        onOpenRoom={(id) => openEditor(id)}
        onJoinRoom={(id) => openEditor(id)}
        onCreateRoom={handleCreateRoom}
        onUploadRoom={handleUploadRoom}
        uploadingName={uploadingName}
        error={homeError}
        onDismissError={() => setHomeError(null)}
      />
    );
  }

  return (
    <EditorApp
      key={editorKey}
      onHome={goHome}
      start={start}
      themePreference={themePreference}
      setThemePreference={setThemePreference}
    />
  );
}
