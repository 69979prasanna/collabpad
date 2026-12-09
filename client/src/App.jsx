// client/src/App.jsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Toolbar } from './components/Toolbar';
import { Sidebar } from './components/Sidebar';
import { CollaboratorsPanel } from './components/CollaboratorsPanel';
import { Editor } from './components/Editor';
import { ShareModal } from './components/ShareModal';
import { EngineStatusBanner } from './components/EngineStatusBanner';
import { Background3D } from './components/Background3D';
import { useCollabSocket } from './hooks/useCollabSocket';
import { EngineBridge, CharId } from './engine/engineBridge';
import { importFile, ImportError } from './lib/fileImport';

// Default documents loaded on first visit
const DEFAULT_DOCUMENTS = [
  { id: 'demo', title: 'Live Collab Demo' },
  { id: 'main-cpp', title: 'main.cpp' },
  { id: 'architecture-notes', title: 'Architecture Specs' },
];

function loadSavedDocuments() {
  try {
    const stored = localStorage.getItem('collabpad_documents');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed.filter(
          (d) => d && typeof d.id === 'string' && d.id.trim() && typeof d.title === 'string'
        );
        if (valid.length > 0) return valid;
      }
    }
  } catch (err) {
    console.warn('[Storage] Could not load documents from localStorage:', err);
  }
  return DEFAULT_DOCUMENTS;
}

function saveDocuments(docs) {
  try {
    localStorage.setItem('collabpad_documents', JSON.stringify(docs));
    return true;
  } catch (err) {
    console.error('[Storage] Could not save documents to localStorage:', err);
    return false;
  }
}

// Provisional siteId for this tab. The server assigns the authoritative,
// collision-free id on join (see onSiteIdAssigned), which is then remembered here.
function getOrCreateSiteId() {
  const stored = sessionStorage.getItem('collabpad_site_id');
  if (stored) return parseInt(stored, 10);
  const newId = Math.floor(Math.random() * 899) + 100; // e.g., 100-999
  sessionStorage.setItem('collabpad_site_id', newId.toString());
  return newId;
}

// Same rule as the server (server_py/main.py _DOC_ID).
const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;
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

// Unguessable id for a new room (#33 will move id generation to the server).
function newRoomId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `doc-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function getInitialTheme() {
  try {
    const saved = localStorage.getItem('collabpad_theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch (e) {
    console.warn('[Storage] Could not read theme from localStorage:', e);
  }
  return 'dark'; // Dark is default
}

export default function App() {
  const [siteId, setSiteId] = useState(getOrCreateSiteId);
  const userName = `Engineer-${siteId}`;
  const siteIdRef = useRef(siteId);
  siteIdRef.current = siteId;
  const [activeDocId, setActiveDocId] = useState(getInitialRoom);
  const [theme, setTheme] = useState(getInitialTheme);
  const [persistenceError, setPersistenceError] = useState(null);
  const [roomError, setRoomError] = useState(() => {
    const requested = getRoomFromUrl();
    return requested && !ROOM_ID.test(requested)
      ? `"${requested}" is not a valid room id, so you are in "${DEFAULT_ROOM}" instead.`
      : null;
  });
  // Rooms this tab may create on join: ones it just made, and the built-in
  // starter rooms. Every other room must already exist on the server (#44).
  const roomsToCreateRef = useRef(new Set(DEFAULT_DOCUMENTS.map((d) => d.id)));
  // Last room the server confirmed, to fall back to when a join is refused.
  const lastJoinedRef = useRef(null);
  // Uploaded files waiting to become rooms: docId -> { text, title }.
  const uploadsRef = useRef(new Map());
  const [uploadingName, setUploadingName] = useState(null);

  const [documents, setDocuments] = useState(loadSavedDocuments);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [text, setText] = useState('');
  const [pendingCount, setPendingCount] = useState(0);

  // Responsive drawer states:
  // Desktop (>=900px): left sidebar open by default
  // Desktop (>=1200px): right sidebar open by default
  // Mobile / Tablet: closed by default so editor is dominant
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = useState(() => {
    return typeof window !== 'undefined' ? window.innerWidth >= 900 : true;
  });
  const [isRightSidebarOpen, setIsRightSidebarOpen] = useState(() => {
    return typeof window !== 'undefined' ? window.innerWidth >= 1200 : false;
  });

  // Track window size for mobile backdrop handling
  const [isMobileOrTablet, setIsMobileOrTablet] = useState(() => {
    return typeof window !== 'undefined' ? window.innerWidth < 900 : false;
  });

  useEffect(() => {
    const handleResize = () => {
      const isMobile = window.innerWidth < 900;
      setIsMobileOrTablet(isMobile);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Keyboard shortcut Ctrl+B / Cmd+B to toggle sidebar
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsLeftSidebarOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Apply theme to document element and persist choice
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('collabpad_theme', theme);
    } catch (e) {
      console.warn('[Storage] Could not save theme preference:', e);
    }
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Track a room in the documents list once the server has let us in
  const handleJoined = useCallback((docId, serverTitle) => {
    lastJoinedRef.current = docId;
    roomsToCreateRef.current.delete(docId);
    uploadsRef.current.delete(docId);
    setDocuments((prev) => {
      if (prev.some((d) => d.id === docId)) return prev;
      const title = serverTitle && serverTitle !== docId ? serverTitle : `Room #${docId}`;
      const updated = [...prev, { id: docId, title }];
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
        setDocuments((prev) => {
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
    userColor,
    sendOperation,
    sendCursor,
  } = useCollabSocket({
    // Overridable at build/dev time (e.g. the E2E tests point at their own server).
    serverUrl: import.meta.env.VITE_WS_URL || 'ws://127.0.0.1:8080',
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
  });

  // Local text modification handler: converts textarea changes into RGA operations
  const handleLocalTextChange = useCallback(
    (newText, cursorPos) => {
      if (isRemoteUpdatingRef.current || !engineRef.current) return;

      const oldText = text;
      if (newText === oldText) return;

      // Fast character insertion detection
      // Find common prefix
      let prefix = 0;
      while (
        prefix < oldText.length &&
        prefix < newText.length &&
        oldText[prefix] === newText[prefix]
      ) {
        prefix++;
      }

      // Find common suffix
      let suffix = 0;
      while (
        suffix < oldText.length - prefix &&
        suffix < newText.length - prefix &&
        oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
      ) {
        suffix++;
      }

      // Process deletions first
      const deletedCount = oldText.length - prefix - suffix;
      if (deletedCount > 0) {
        for (let i = prefix + deletedCount - 1; i >= prefix; i--) {
          const targetId = engineRef.current.getIdAt(i);
          if (targetId && !targetId.isRoot()) {
            const delOp = engineRef.current.localDelete(targetId);
            if (delOp) {
              sendOperation({
                type: 'delete',
                siteId: delOp.siteId,
                clock: delOp.clock,
                targetId: { siteId: delOp.targetId.siteId, clock: delOp.targetId.clock },
              });
            }
          }
        }
      }

      const insertedText = newText.substring(prefix, newText.length - suffix);

      // Apply insertions
      if (insertedText.length > 0) {
        let currentAfterId =
          prefix > 0 ? engineRef.current.getIdAt(prefix - 1) : CharId.root();

        for (let i = 0; i < insertedText.length; i++) {
          const ch = insertedText[i];
          const op = engineRef.current.localInsertAfter(currentAfterId, ch);
          currentAfterId = new CharId(op.id.siteId, op.id.clock);

          // Transmit over WebSocket
          sendOperation(op);
        }
      }

      setText(newText);
    },
    [text, sendOperation]
  );

  // Active doc title
  const activeDoc = documents.find((d) => d.id === activeDocId) || {
    id: activeDocId,
    title: activeDocId,
  };

  const handleUpdateTitle = useCallback(
    (newTitle) => {
      const trimmed = (newTitle || '').trim();
      if (!trimmed) {
        return;
      }

      const previousDocs = documents;
      const nextDocs = documents.map((d) =>
        d.id === activeDocId ? { ...d, title: newTitle } : d
      );

      const ok = saveDocuments(nextDocs);
      if (!ok) {
        setPersistenceError('Failed to persist document rename to storage.');
        setDocuments(previousDocs); // Rollback on failure
        return;
      }
      setPersistenceError(null);
      setDocuments(nextDocs);
    },
    [documents, activeDocId]
  );

  const handleSelectDoc = useCallback((docId) => {
    setActiveDocId(docId);
    setRoomInUrl(docId);
  }, []);

  const handleCreateDoc = useCallback(() => {
    const newId = newRoomId();
    const newTitle = `New Document ${newId}`;
    const newDoc = { id: newId, title: newTitle };
    const nextDocs = [...documents, newDoc];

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
  }, [documents]);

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

  const handleCloseDrawers = useCallback(() => {
    if (isMobileOrTablet) {
      setIsLeftSidebarOpen(false);
      setIsRightSidebarOpen(false);
    }
  }, [isMobileOrTablet]);

  return (
    <div className="app-container">
      {/* Decorative animated 3D backdrop */}
      <Background3D />

      {/* Top Toolbar */}
      <Toolbar
        docTitle={activeDoc.title}
        setDocTitle={handleUpdateTitle}
        docId={activeDocId}
        connectionStatus={connectionStatus}
        collaboratorsCount={collaborators.length + 1}
        onOpenShare={() => setIsShareOpen(true)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        isLeftSidebarOpen={isLeftSidebarOpen}
        onToggleLeftSidebar={() => setIsLeftSidebarOpen((prev) => !prev)}
        isRightSidebarOpen={isRightSidebarOpen}
        onToggleRightSidebar={() => setIsRightSidebarOpen((prev) => !prev)}
      />

      {/* Persistence Error Notification Banner */}
      {persistenceError && (
        <div className="persistence-error-banner" role="alert">
          <span>{persistenceError}</span>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setPersistenceError(null)}
            style={{ color: 'inherit', padding: '2px 8px' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {roomError && (
        <div className="persistence-error-banner" role="alert">
          <span>{roomError}</span>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setRoomError(null)}
            style={{ color: 'inherit', padding: '2px 8px' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Body with Three-Region Layout */}
      <div className="app-body">
        {/* Backdrop for Mobile / Tablet Slide-Out Drawers */}
        {isMobileOrTablet && (isLeftSidebarOpen || isRightSidebarOpen) && (
          <div
            className="drawer-backdrop visible"
            onClick={handleCloseDrawers}
            aria-label="Close menu overlay"
          />
        )}

        {/* Left Sidebar: Workspaces & Shared Documents */}
        <Sidebar
          documents={documents}
          activeDocId={activeDocId}
          onSelectDoc={handleSelectDoc}
          onCreateDoc={handleCreateDoc}
          onUploadDoc={handleUploadDoc}
          uploadingName={uploadingName}
          onJoinRoom={handleJoinRoom}
          isOpen={isLeftSidebarOpen}
          onClose={() => setIsLeftSidebarOpen(false)}
        />

        {/* Center Workspace (Dominant Region) */}
        <main className="editor-workspace">
          <EngineStatusBanner
            pendingCount={engineRef.current ? engineRef.current.pendingOps.length : 0}
            charCount={text ? text.length : 0}
          />

          <Editor
            text={text}
            onLocalTextChange={handleLocalTextChange}
            remoteCursors={remoteCursors}
            onCursorChange={sendCursor}
          />
        </main>

        {/* Right Sidebar: Collaborators & Operations */}
        <CollaboratorsPanel
          collaborators={collaborators}
          currentSiteId={siteId}
          currentUserName={userName}
          currentUserColor={userColor}
          activityFeed={activityFeed}
          isOpen={isRightSidebarOpen}
          onClose={() => setIsRightSidebarOpen(false)}
        />
      </div>

      {/* Share / Invite Modal */}
      {isShareOpen && (
        <ShareModal docId={activeDocId} onClose={() => setIsShareOpen(false)} />
      )}
    </div>
  );
}
