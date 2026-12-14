// client/src/App.jsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X, FilePlus2, Upload, Loader2 } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { CollaboratorsPanel } from './components/CollaboratorsPanel';
import { DocumentPane } from './components/DocumentPane';
import { ShareModal, inviteUrlFor } from './components/ShareModal';
import { useCollabSocket, COLLAB_COLORS } from './hooks/useCollabSocket';
import { useRoom, createRoom } from './hooks/useRoom';
import { useTheme } from './lib/theme';
import { usePersistentPrefs } from './lib/prefs';
import { EngineBridge } from './engine/engineBridge';
import { importFile, ImportError, ACCEPTED_HINT } from './lib/fileImport';
import { applySplices, UndoHistory } from './lib/localEdits';
import { Dashboard, SECTIONS } from './components/Dashboard';
import {
  ROOM_ID,
  STORAGE_KEY,
  loadSavedRooms,
  saveRooms,
  rememberRoom,
  legacyNames,
  newDocId,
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

// Where the app is, from the URL: the home screen at "/" (a section with
// "?view="), or a room at "?room=<roomId>" showing "&doc=<docId>" (the room's
// first document when absent). An old "?room=<docId>" link still works: the
// server opens the room holding that document.
function readRoute() {
  try {
    const params = new URLSearchParams(window.location.search);
    const room = (params.get('room') || '').trim();
    const doc = (params.get('doc') || '').trim();
    return { roomId: room || null, docId: doc && ROOM_ID.test(doc) ? doc : null };
  } catch (e) {
    return { roomId: null, docId: null };
  }
}

function writeUrl(change, replace = false) {
  try {
    const url = new URL(window.location);
    for (const [key, value] of Object.entries(change)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history[replace ? 'replaceState' : 'pushState']({}, '', url);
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

// What anyone in a room can do whether or not it has documents yet: add a
// blank document, upload a file into it, rename it, or go to another room.
function useRoomActions({ roomApi, setRoomError, onOpenRoom }) {
  const [uploadingName, setUploadingName] = useState(null);

  const handleCreateDoc = useCallback(() => {
    setRoomError(null);
    roomApi.addDoc({ docId: newDocId(), title: 'Untitled' });
  }, [roomApi, setRoomError]);

  // Read the file's text in the browser; the server checks it and adds it
  const handleUploadDoc = useCallback(
    async (file) => {
      setRoomError(null);
      setUploadingName(file.name);
      try {
        const { text, title, fileName } = await importFile(file);
        roomApi.addDoc({ docId: newDocId(), title, text, fileName });
      } catch (err) {
        setRoomError(err instanceof ImportError ? err.message : `"${file.name}" could not be imported.`);
        if (!(err instanceof ImportError)) console.error('[Upload]', err);
      } finally {
        setUploadingName(null);
      }
    },
    [roomApi, setRoomError]
  );

  const handleRenameRoom = useCallback(
    (name) => {
      const trimmed = (name || '').trim();
      if (trimmed) roomApi.renameRoom(trimmed);
    },
    [roomApi]
  );

  const handleJoinRoom = useCallback(
    (roomId) => {
      const cleanId = (roomId || '').trim();
      if (!cleanId) return;
      if (!ROOM_ID.test(cleanId)) {
        setRoomError(`"${cleanId}" is not a valid room id. Use 1-64 letters, digits, "-" or "_".`);
        return;
      }
      setRoomError(null);
      onOpenRoom(cleanId);
    },
    [onOpenRoom, setRoomError]
  );

  return { uploadingName, handleCreateDoc, handleUploadDoc, handleRenameRoom, handleJoinRoom };
}

// The editor for one open room: its documents in the sidebar, one of them in
// the editor. `room` is the room as the server last sent it; `roomApi` changes it.
function EditorApp({
  room,
  roomApi,
  initialDocId,
  addedDoc,
  roomError,
  setRoomError,
  onHome,
  onOpenRoom,
  themePreference,
  setThemePreference,
}) {
  const [siteId, setSiteId] = useState(getOrCreateSiteId);
  const userName = `Engineer-${siteId}`;
  const siteIdRef = useRef(siteId);
  siteIdRef.current = siteId;
  const documents = room.documents.map((d) => ({ id: d.docId, title: d.title }));
  const [activeDocId, setActiveDocId] = useState(() =>
    documents.some((d) => d.id === initialDocId) ? initialDocId : documents[0].id
  );
  const { uploadingName, handleCreateDoc, handleUploadDoc, handleRenameRoom, handleJoinRoom } = useRoomActions({
    roomApi,
    setRoomError,
    onOpenRoom,
  });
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

  // A document someone removed from the room: show the first one instead
  const firstDocId = documents[0].id;
  const activeInRoom = documents.some((d) => d.id === activeDocId);
  useEffect(() => {
    if (!activeInRoom) setActiveDocId(firstDocId);
  }, [activeInRoom, firstDocId]);

  // A document this tab just added (new or uploaded) opens straight away
  useEffect(() => {
    if (addedDoc) setActiveDocId(addedDoc.docId);
  }, [addedDoc]);

  // Keep the shown document in the URL (left out for the room's first one)
  useEffect(() => {
    writeUrl({ room: room.roomId, doc: activeDocId === firstDocId ? null : activeDocId }, true);
  }, [room.roomId, activeDocId, firstDocId]);

  const lastJoinedRef = useRef(null);
  const handleJoined = useCallback((docId) => {
    lastJoinedRef.current = docId;
  }, []);

  // The server refused to join a document of this room (e.g. its file is gone)
  const handleJoinError = useCallback(
    (err) => {
      setRoomError(err.message || 'Could not open that document.');
      const fallback = lastJoinedRef.current && lastJoinedRef.current !== err.docId ? lastJoinedRef.current : null;
      if (fallback) setActiveDocId(fallback);
    },
    [setRoomError]
  );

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
    },
    []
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

  const activeDoc = documents.find((d) => d.id === activeDocId) || documents[0];

  // Changes to the room go to the server, which sends everyone the new room
  const handleRenameDoc = useCallback(
    (docId, newTitle) => {
      const trimmed = (newTitle || '').trim();
      if (trimmed) roomApi.renameDoc(docId, trimmed);
    },
    [roomApi]
  );
  const handleUpdateTitle = useCallback(
    (newTitle) => handleRenameDoc(activeDocId, newTitle),
    [handleRenameDoc, activeDocId]
  );
  // Take a document  // Take a document out of the room (its file is kept on the server)
  const handleRemoveDoc = useCallback((docId) => roomApi.removeDoc(docId), [roomApi]);

  const handleCopyLink = useCallback((docId) => copyText(inviteUrlFor(room.roomId, docId)), [room.roomId]);
  const handleCopyId = useCallback((id) => copyText(id || room.roomId), [room.roomId]);

  const handleSelectDoc = useCallback((docId) => setActiveDocId(docId), []);

  const people = [
    { key: `self-${siteId}`, name: userName, color: userColor, self: true },
    ...collaborators.map((c) => ({
      key: String(c.siteId),
      name: c.name || `User ${c.siteId}`,
      color: c.color,
    })),
  ];

  const banners = [roomError && { key: 'room', text: roomError, dismiss: () => setRoomError(null) }].filter(
    Boolean
  );

  return (
    <div
      className={`app ${isLeftOpen && !leftIsDrawer ? 'has-left' : ''} ${
        isRightOpen && !rightIsDrawer ? 'has-right' : ''
      }`}
    >
      <TopBar
        onHome={onHome}
        roomName={room.name}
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
          roomId={room.roomId}
          roomName={room.name}
          onRenameRoom={handleRenameRoom}
          documents={documents}
          activeDocId={activeDocId}
          onSelectDoc={handleSelectDoc}
          onCreateDoc={handleCreateDoc}
          onUploadDoc={handleUploadDoc}
          uploadingName={uploadingName}
          onJoinRoom={handleJoinRoom}
          onRenameDoc={handleRenameDoc}
          onRemoveDoc={handleRemoveDoc}
          onCopyLink={handleCopyLink}
          onCopyId={handleCopyId}
          isOpen={isLeftOpen}
          isDrawer={leftIsDrawer}
          onClose={leftIsDrawer ? closeDrawer : toggleLeft}
        />

        <DocumentPane
          docId={activeDocId}
          roomId={room.roomId}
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
          docId={room.roomId}
          docTitle={room.name}
          people={people}
          onCopy={copyText}
          onClose={() => setIsShareOpen(false)}
        />
      )}
    </div>
  );
}

// Home screen section from "/?view=all" (Home when absent or unknown)
function sectionFromUrl() {
  try {
    const v = new URLSearchParams(window.location.search).get('view');
    return v && v !== 'home' && Object.hasOwn(SECTIONS, v) ? v : 'home';
  } catch {
    return 'home';
  }
}

function RoomMissing({ roomId, message, onHome }) {
  return (
    <div className="room-missing">
      <div className="room-missing-card" role="alert">
        <h1>Room not found</h1>
        <p>
          {ROOM_ID.test(roomId)
            ? `Room "${roomId}" was not found. Check the id or ask for a new invite link.`
            : message || `"${roomId}" is not a valid room id.`}
        </p>
        <button type="button" className="btn btn-primary" onClick={onHome}>
          Back to your rooms
        </button>
      </div>
    </div>
  );
}

// A room with no documents yet (a new room starts like this): the room's
// sidebar, and a prompt to add a blank document or upload a file.
function EmptyRoom({ room, roomApi, roomError, setRoomError, onHome, onOpenRoom, themePreference, setThemePreference }) {
  const { uploadingName, handleCreateDoc, handleUploadDoc, handleRenameRoom, handleJoinRoom } = useRoomActions({
    roomApi,
    setRoomError,
    onOpenRoom,
  });
  const [isShareOpen, setIsShareOpen] = useState(false);
  const fileRef = useRef(null);
  const noop = useCallback(() => {}, []);

  return (
    <div className="app has-left">
      <TopBar
        onHome={onHome}
        roomName={room.name}
        docTitle={null}
        onRenameDoc={noop}
        connectionStatus="online"
        people={[]}
        onOpenShare={() => setIsShareOpen(true)}
        themePreference={themePreference}
        onThemeChange={setThemePreference}
        isLeftOpen
        onToggleLeft={noop}
        isRightOpen={false}
        onToggleRight={noop}
      />
      {roomError && (
        <div className="banners">
          <div className="banner" role="alert">
            <span>{roomError}</span>
            <button type="button" className="icon-btn icon-btn-sm" onClick={() => setRoomError(null)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        </div>
      )}
      <div className="app-body">
        <Sidebar
          roomId={room.roomId}
          roomName={room.name}
          onRenameRoom={handleRenameRoom}
          documents={[]}
          activeDocId={null}
          onSelectDoc={noop}
          onCreateDoc={handleCreateDoc}
          onUploadDoc={handleUploadDoc}
          uploadingName={uploadingName}
          onJoinRoom={handleJoinRoom}
          onRenameDoc={noop}
          onRemoveDoc={noop}
          onCopyLink={() => copyText(inviteUrlFor(room.roomId))}
          onCopyId={() => copyText(room.roomId)}
          isOpen
          isDrawer={false}
          onClose={noop}
        />
        <main className="doc-pane empty-room" aria-label="Document">
          <div className="empty-room-card">
            <h1 className="empty-room-title">This room has no documents yet</h1>
            <p className="empty-room-text">Start a blank document or upload a file. Everyone in the room sees it straight away.</p>
            <div className="empty-room-actions">
              <button type="button" className="btn btn-primary" onClick={handleCreateDoc}>
                <FilePlus2 size={15} strokeWidth={1.9} /> New document
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => fileRef.current && fileRef.current.click()}
                disabled={!!uploadingName}
              >
                {uploadingName ? <Loader2 size={15} className="spin" /> : <Upload size={15} strokeWidth={1.9} />}
                {uploadingName ? `Importing ${uploadingName}…` : 'Upload a file'}
              </button>
            </div>
            <p className="empty-room-hint">Uploads: {ACCEPTED_HINT}</p>
            <input
              ref={fileRef}
              type="file"
              hidden
              aria-label="Upload a file into this room"
              onChange={(e) => {
                const file = e.target.files && e.target.files[0];
                e.target.value = '';
                if (file) handleUploadDoc(file);
              }}
            />
          </div>
        </main>
      </div>
      {isShareOpen && (
        <ShareModal docId={room.roomId} docTitle={room.name} people={[]} onCopy={copyText} onClose={() => setIsShareOpen(false)} />
      )}
    </div>
  );
}

// One open room: loads it from the server, then shows its documents in the
// editor, or the empty room when it has none.
function RoomView({ roomId, initialDocId, onHome, onOpenRoom, onRoomLoaded, themePreference, setThemePreference }) {
  const [roomError, setRoomError] = useState(null);
  const [addedDoc, setAddedDoc] = useState(null);
  const roomApi = useRoom(SERVER_URL, roomId, {
    onDocAdded: (docId) => setAddedDoc({ docId }),
    onError: (err) => setRoomError(err.message || 'The room could not be changed.'),
  });
  const { room } = roomApi;

  useEffect(() => {
    if (!room) return;
    // A room made from an old document gets the name this browser knew it by
    const names = legacyNames(loadSavedRooms(), room);
    if (names) {
      roomApi.renameRoom(names.roomName);
      if (names.docTitle) roomApi.renameDoc(room.documents[0].docId, names.docTitle);
    }
    onRoomLoaded(room, roomId);
  }, [room, roomId, onRoomLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  if (roomApi.notFound) return <RoomMissing roomId={roomId} message={roomApi.notFound} onHome={onHome} />;
  if (!room) {
    return (
      <div className="room-loading" role="status">
        Opening room…
      </div>
    );
  }
  const shared = { room, roomApi, roomError, setRoomError, onHome, onOpenRoom, themePreference, setThemePreference };
  if (room.documents.length === 0) return <EmptyRoom {...shared} />;
  return (
    <EditorApp
      key={room.roomId}
      {...shared}
      initialDocId={(addedDoc && addedDoc.docId) || initialDocId || roomApi.firstDocId}
      addedDoc={addedDoc}
    />
  );
}

export default function App() {
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const [route, setRoute] = useState(readRoute);
  // Bumped on every open so the room view starts fresh
  const [openCount, setOpenCount] = useState(0);
  const [homeError, setHomeError] = useState(null);
  const [siteId] = useState(getOrCreateSiteId);
  const [section, setSection] = useState(sectionFromUrl);
  // This browser's rooms, as the home screen shows them
  const [homeRooms, setHomeRooms] = useState(loadSavedRooms);

  // Back / forward between the home screen, its sections and rooms
  useEffect(() => {
    const onPop = () => {
      setRoute(readRoute());
      setSection(sectionFromUrl());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Re-read the list on coming home, and whenever another tab changes it
  const atHome = !route.roomId;
  useEffect(() => {
    if (atHome) setHomeRooms(loadSavedRooms());
  }, [atHome]);
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY || e.key === null) setHomeRooms(loadSavedRooms());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const showSection = useCallback((next) => {
    writeUrl({ room: null, doc: null, view: next === 'home' ? null : next });
    setSection(next);
  }, []);

  const saveRoomList = useCallback((next) => {
    if (!saveRooms(next)) {
      setHomeError('Could not update the room list on this browser.');
      return false;
    }
    setHomeRooms(next);
    return true;
  }, []);

  // Star, trash, restore or delete a room in this browser's list
  const handleRoomChange = useCallback(
    (roomId, change) => {
      const current = loadSavedRooms();
      const next = updateRoom(current, roomId, change);
      if (next !== current) saveRoomList(next);
    },
    [saveRoomList]
  );

  const openRoom = useCallback((roomId, { docId = null } = {}) => {
    writeUrl({ room: roomId, doc: docId });
    setRoute({ roomId, docId });
    setHomeError(null);
    setOpenCount((n) => n + 1);
  }, []);

  const goHome = useCallback(() => {
    writeUrl({ room: null, doc: null });
    setRoute({ roomId: null, docId: null });
    setSection(sectionFromUrl());
  }, []);

  // The server sent a room: remember it on this browser (an old document link
  // may have led to a different room id, which then goes in the URL)
  const handleRoomLoaded = useCallback((room, requestedId) => {
    saveRooms(rememberRoom(loadSavedRooms(), room, { requestedId }));
    if (room.roomId !== requestedId) writeUrl({ room: room.roomId }, true);
  }, []);

  // New room (from the dialog): made on the server first, empty; then it is
  // recorded on this browser and opened. Returns a message when it fails.
  const handleCreateRoom = useCallback(
    async ({ roomId, name }) => {
      const problem = await createRoom(SERVER_URL, { roomId, name });
      if (problem) return problem;
      saveRoomList([...loadSavedRooms().filter((r) => r.id !== roomId), { id: roomId, name, createdAt: Date.now() }]);
      openRoom(roomId);
      return null;
    },
    [openRoom, saveRoomList]
  );

  if (!route.roomId) {
    return (
      <Dashboard
        rooms={homeRooms}
        section={section}
        onSection={showSection}
        onRoomChange={handleRoomChange}
        serverUrl={SERVER_URL}
        siteId={siteId}
        userName={`Engineer-${siteId}`}
        userColor={COLLAB_COLORS[(siteId || 1) % COLLAB_COLORS.length]}
        themePreference={themePreference}
        onThemeChange={setThemePreference}
        onOpenRoom={(id, docId) => openRoom(id, { docId })}
        onJoinRoom={(id) => openRoom(id)}
        onCreateRoom={handleCreateRoom}
        error={homeError}
        onDismissError={() => setHomeError(null)}
      />
    );
  }

  return (
    <RoomView
      key={`${route.roomId}:${openCount}`}
      roomId={route.roomId}
      initialDocId={route.docId}
      onHome={goHome}
      onOpenRoom={(id) => openRoom(id)}
      onRoomLoaded={handleRoomLoaded}
      themePreference={themePreference}
      setThemePreference={setThemePreference}
    />
  );
}
