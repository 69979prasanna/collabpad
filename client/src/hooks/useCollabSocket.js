// client/src/hooks/useCollabSocket.js
// Dedicated WebSocket management hook for CollabPad.
// Handles room joining, operation relay, collaborator presence, cursor synchronization,
// bounded exponential backoff reconnection, and missed-operation recovery.

import { useState, useEffect, useRef, useCallback } from 'react';

export const COLLAB_COLORS = [
  '#6366f1', // Primary accent (Indigo)
  '#38bdf8', // Information (Sky)
  '#10b981', // Success (Emerald)
  '#f59e0b', // Warning (Amber)
  '#8b5cf6', // Secondary collaboration accent (Violet)
  '#ec4899', // Pink
  '#3b82f6', // Blue
  '#14b8a6', // Teal
];

export function useCollabSocket({
  serverUrl = 'ws://127.0.0.1:8080',
  docId = 'default',
  siteId,
  userName = 'Collaborator',
  onRemoteOp,
  onSync,
  onSiteIdAssigned,
  // Ask the server to create the room if it does not exist yet. A plain join
  // of an unknown room is rejected with an `error` message (#44).
  createRoom = false,
  // Optional { text, title } to create the room from an uploaded file.
  createWith = null,
  onJoined,
  onJoinError,
  // The name this client shows for the document (e.g. "main.cpp"). The server
  // checks its extension and answers with the original format via onFileType.
  fileName = '',
  onFileType,
}) {
  const [connectionStatus, setConnectionStatus] = useState('connecting'); // 'connecting' | 'online' | 'offline'
  const [sessionId, setSessionId] = useState(null);
  const [collaborators, setCollaborators] = useState([]);
  const [remoteCursors, setRemoteCursors] = useState({});
  const [activityFeed, setActivityFeed] = useState([]);
  const [queuedCount, setQueuedCount] = useState(0); // edits waiting for a connection

  const wsRef = useRef(null);
  const namesRef = useRef(new Map()); // siteId -> display name, for the activity feed
  const knownRef = useRef(new Set()); // siteIds already announced as present
  const reconnectTimeoutRef = useRef(null);
  const presenceIntervalRef = useRef(null);
  const pruneIntervalRef = useRef(null);
  const backoffDelayRef = useRef(1000); // Initial 1000ms backoff
  const offlineQueueRef = useRef([]); // Buffer ops created while offline
  const lastCursorSendRef = useRef(0); // Throttle cursor broadcasts
  const trailingCursorRef = useRef(null); // Last throttled cursor, sent after the window

  const onRemoteOpRef = useRef(onRemoteOp);
  onRemoteOpRef.current = onRemoteOp;

  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  const onSiteIdAssignedRef = useRef(onSiteIdAssigned);
  onSiteIdAssignedRef.current = onSiteIdAssigned;

  const createRoomRef = useRef(createRoom);
  createRoomRef.current = createRoom;
  const createWithRef = useRef(createWith);
  createWithRef.current = createWith;
  const onJoinedRef = useRef(onJoined);
  onJoinedRef.current = onJoined;
  const onJoinErrorRef = useRef(onJoinError);
  onJoinErrorRef.current = onJoinError;
  const onFileTypeRef = useRef(onFileType);
  onFileTypeRef.current = onFileType;

  // Pick deterministic color based on siteId
  const userColor = COLLAB_COLORS[(siteId || 1) % COLLAB_COLORS.length];

  // The server may assign a different siteId on join. The connection effect
  // reads identity through refs so adopting it does not tear down the socket.
  const siteIdRef = useRef(siteId);
  siteIdRef.current = siteId;
  const userNameRef = useRef(userName);
  userNameRef.current = userName;
  const userColorRef = useRef(userColor);
  userColorRef.current = userColor;

  // Activity feed. Repeated entries with the same `group` key (one person's
  // edits, edits buffered offline) within a minute collapse into one entry
  // with a count, so the feed shows meaningful events, not every keystroke.
  const logActivity = useCallback((message, type = 'info', group = null) => {
    const now = Date.now();
    const time = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setActivityFeed(prev => {
      const top = prev[0];
      if (group && top && top.group === group && now - top.ts < 60000) {
        return [{ ...top, ts: now, time, message, count: top.count + 1 }, ...prev.slice(1)];
      }
      return [
        { id: Math.random().toString(36).substring(2, 9), ts: now, time, message, type, group, count: 1 },
        ...prev.slice(0, 40),
      ];
    });
  }, []);

  const send = useCallback((payload) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  // Send an RGA operation to the room (buffers if offline)
  const sendOperation = useCallback((op) => {
    const payload = {
      type: 'op',
      docId,
      siteId,
      op,
    };

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    } else {
      // Buffer offline operation for safe recovery upon reconnection
      offlineQueueRef.current.push(payload);
      setQueuedCount(offlineQueueRef.current.length);
      logActivity('Edits saved locally while offline', 'offline', 'offline');
      return false;
    }
  }, [docId, siteId, logActivity]);

  // Broadcast local cursor position (throttled to ~45ms). A cursor dropped by
  // the throttle is sent once the window ends, so peers see the final position.
  const sendCursor = useCallback((cursorPos, status = 'editing') => {
    const now = Date.now();
    const wait = 45 - (now - lastCursorSendRef.current);
    if (wait > 0) {
      if (trailingCursorRef.current) clearTimeout(trailingCursorRef.current);
      trailingCursorRef.current = setTimeout(() => {
        trailingCursorRef.current = null;
        lastCursorSendRef.current = Date.now();
        send({
          type: 'cursor',
          docId,
          siteId,
          name: userName,
          color: userColor,
          cursor: cursorPos,
          status,
        });
      }, wait);
      return false;
    }
    lastCursorSendRef.current = now;

    return send({
      type: 'cursor',
      docId,
      siteId,
      name: userName,
      color: userColor,
      cursor: cursorPos,
      status,
    });
  }, [send, docId, siteId, userName, userColor]);

  // Connect and lifecycle with bounded exponential backoff
  useEffect(() => {
    let isCancelled = false;

    function scheduleReconnect() {
      if (isCancelled) return;
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);

      // Bounded exponential backoff: 1s, ~1.8s, ~3.2s, ... up to 15s max with jitter
      const currentDelay = backoffDelayRef.current;
      const jitter = Math.floor(Math.random() * 400);
      const nextDelay = Math.min(15000, Math.floor(currentDelay * 1.8) + jitter);
      backoffDelayRef.current = nextDelay;

      console.log(`[WebSocket] Scheduling reconnection in ${currentDelay}ms...`);
      reconnectTimeoutRef.current = setTimeout(connect, currentDelay);
    }

    function connect() {
      if (isCancelled) return;
      setConnectionStatus('connecting');

      try {
        const ws = new WebSocket(serverUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (isCancelled) {
            ws.close();
            return;
          }
          console.log(`[WebSocket] Connected to ${serverUrl}. Joining room "${docId}"...`);
          setConnectionStatus('online');
          backoffDelayRef.current = 1000; // Reset backoff on successful connection

          // Send join message per protocol (presence follows once the server
          // has confirmed which siteId this client must use)
          const join = {
            type: 'join',
            docId,
            siteId: siteIdRef.current,
            name: userNameRef.current,
          };
          if (createRoomRef.current) {
            join.create = true;
            if (createWithRef.current) {
              join.text = createWithRef.current.text;
              join.title = createWithRef.current.title;
              if (createWithRef.current.fileName) join.fileName = createWithRef.current.fileName;
            }
          }
          ws.send(JSON.stringify(join));
        };

        ws.onmessage = (event) => {
          if (isCancelled) return;
          try {
            const data = JSON.parse(event.data);

            if (data.type === 'joined') {
              setSessionId(data.sessionId);
              console.log(`[WebSocket] Successfully joined room "${data.docId}" (Session #${data.sessionId})`);
              logActivity('You joined the document', 'connect');
              if (onJoinedRef.current) onJoinedRef.current(data.docId, data.title);

              // Adopt the server-assigned siteId before loading state or sending
              // anything, so this client's character ids can never collide.
              let mySiteId = siteIdRef.current;
              let myName = userNameRef.current;
              let myColor = userColorRef.current;
              if (Number.isInteger(data.siteId) && data.siteId > 0 && data.siteId !== mySiteId) {
                mySiteId = data.siteId;
                myName = `Engineer-${mySiteId}`;
                myColor = COLLAB_COLORS[mySiteId % COLLAB_COLORS.length];
                siteIdRef.current = mySiteId;
                userNameRef.current = myName;
                userColorRef.current = myColor;
                if (onSiteIdAssignedRef.current) onSiteIdAssignedRef.current(mySiteId);
              }

              // Load persistent document snapshot if present
              if (data.snapshot && onSyncRef.current) {
                onSyncRef.current(data.snapshot);
              }

              // Flush any operations buffered while offline. The snapshot just
              // loaded replaced the local document and does not contain them
              // yet, so re-apply them locally first (applyOperation skips any
              // it already has), otherwise they would vanish from this screen
              // until the next reload.
              if (offlineQueueRef.current.length > 0) {
                if (data.snapshot && onRemoteOpRef.current) {
                  for (const queued of offlineQueueRef.current) {
                    onRemoteOpRef.current(queued.op, queued.siteId);
                  }
                }
                console.log(`[WebSocket] Flushing ${offlineQueueRef.current.length} offline operations to server...`);
                const flushed = offlineQueueRef.current.length;
                while (offlineQueueRef.current.length > 0) {
                  const queuedOp = offlineQueueRef.current.shift();
                  ws.send(JSON.stringify(queuedOp));
                }
                setQueuedCount(0);
                logActivity(`Sent ${flushed} offline edit${flushed === 1 ? '' : 's'} to the room`, 'sync');
              }

              // Announce presence under the confirmed identity
              ws.send(JSON.stringify({
                type: 'presence',
                docId,
                siteId: mySiteId,
                name: myName,
                color: myColor,
                status: 'online',
              }));
            } else if (data.type === 'error') {
              // The server refused the join (unknown room or invalid id); this
              // socket is not in any room, so the app picks where to go instead.
              console.warn(`[WebSocket] Join refused: ${data.code}`);
              if (onJoinErrorRef.current) onJoinErrorRef.current(data);
            } else if (data.type === 'file_type') {
              if (data.docId === docId && onFileTypeRef.current) {
                onFileTypeRef.current(typeof data.fileType === 'string' ? data.fileType : '');
              }
            } else if (data.type === 'sync') {
              if (data.docId === docId && data.snapshot && onSyncRef.current) {
                onSyncRef.current(data.snapshot);
                logActivity('Caught up with the latest version', 'sync', 'sync');
              }
            } else if (data.type === 'op') {
              if (data.docId === docId && data.siteId !== siteIdRef.current) {
                if (onRemoteOpRef.current) {
                  onRemoteOpRef.current(data.op, data.siteId);
                }
                const who = namesRef.current.get(data.siteId) || `Site #${data.siteId}`;
                logActivity(`${who} edited`, 'edit', `edit-${data.siteId}`);
              }
            } else if (data.type === 'cursor') {
              if (data.docId === docId && data.siteId !== siteIdRef.current) {
                if (data.name) namesRef.current.set(data.siteId, data.name);
                setRemoteCursors(prev => ({
                  ...prev,
                  [data.siteId]: {
                    name: data.name || `User ${data.siteId}`,
                    color: data.color || '#6366f1',
                    cursor: data.cursor,
                    status: data.status || 'editing',
                    lastSeen: Date.now(),
                  },
                }));

                // Update collaborator list
                setCollaborators(prev => {
                  const exists = prev.some(c => c.siteId === data.siteId);
                  if (!exists) {
                    return [...prev, {
                      siteId: data.siteId,
                      name: data.name,
                      color: data.color,
                      status: data.status || 'online',
                      lastSeen: Date.now(),
                      isSelf: false,
                    }];
                  }
                  return prev.map(c => c.siteId === data.siteId
                    ? { ...c, status: data.status || c.status, lastSeen: Date.now() }
                    : c
                  );
                });
              }
            } else if (data.type === 'presence') {
              if (data.docId === docId && data.siteId !== siteIdRef.current) {
                if (data.status === 'offline' || data.event === 'leave') {
                  // Collaborator disconnected or left room
                  knownRef.current.delete(data.siteId);
                  setCollaborators(prev => prev.filter(c => c.siteId !== data.siteId));
                  setRemoteCursors(prev => {
                    const next = { ...prev };
                    delete next[data.siteId];
                    return next;
                  });
                  logActivity(`${data.name || `User ${data.siteId}`} left`, 'presence');
                } else {
                  // Active presence update. The 8s heartbeat repeats this, so
                  // only a first sighting counts as someone joining.
                  const isNew = !knownRef.current.has(data.siteId);
                  if (data.name) namesRef.current.set(data.siteId, data.name);
                  knownRef.current.add(data.siteId);
                  setCollaborators(prev => {
                    const filtered = prev.filter(c => c.siteId !== data.siteId);
                    return [...filtered, {
                      siteId: data.siteId,
                      name: data.name,
                      color: data.color,
                      status: data.status || 'online',
                      isSelf: false,
                      lastSeen: Date.now(),
                    }];
                  });
                  if (isNew) logActivity(`${data.name || `User ${data.siteId}`} joined`, 'presence');
                }
              }
            }
          } catch (err) {
            console.error('[WebSocket] Error parsing incoming message:', err);
          }
        };

        // A socket from a closed effect (room switch, React StrictMode's
        // double mount) can report its close after the new socket is up;
        // it must not mark the live connection as offline.
        const isStale = () => isCancelled || wsRef.current !== ws;

        ws.onerror = (error) => {
          if (isStale()) return;
          console.warn('[WebSocket] Error encountered:', error);
          setConnectionStatus('offline');
        };

        ws.onclose = () => {
          if (isStale()) return;
          console.log('[WebSocket] Connection closed.');
          setConnectionStatus('offline');
          setSessionId(null);
          scheduleReconnect();
        };
      } catch (err) {
        console.error('[WebSocket] Connection exception:', err);
        setConnectionStatus('offline');
        scheduleReconnect();
      }
    }

    connect();

    // Heartbeat presence announcement every 8s
    presenceIntervalRef.current = setInterval(() => {
      send({
        type: 'presence',
        docId,
        siteId: siteIdRef.current,
        name: userNameRef.current,
        color: userColorRef.current,
        status: 'online',
      });
    }, 8000);

    // Housekeeping: mark collaborators as idle if inactive > 4s
    pruneIntervalRef.current = setInterval(() => {
      const now = Date.now();
      setCollaborators(prev => prev.map(c => {
        if (c.lastSeen && now - c.lastSeen > 4000 && c.status === 'editing') {
          return { ...c, status: 'idle' };
        }
        return c;
      }));
    }, 2000);

    return () => {
      isCancelled = true;
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (presenceIntervalRef.current) clearInterval(presenceIntervalRef.current);
      if (pruneIntervalRef.current) clearInterval(pruneIntervalRef.current);
      if (trailingCursorRef.current) clearTimeout(trailingCursorRef.current);
      knownRef.current = new Set();
      // Leaving this room: its people, carets and activity no longer apply
      setCollaborators([]);
      setRemoteCursors({});
      setActivityFeed([]);
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [serverUrl, docId, send, logActivity]);

  // Ask the server which original format this document has, once joined and
  // again whenever the document is renamed.
  useEffect(() => {
    if (sessionId == null) return;
    send({ type: 'file_type', docId, fileName });
  }, [sessionId, docId, fileName, send]);

  return {
    connectionStatus,
    sessionId,
    collaborators,
    remoteCursors,
    activityFeed,
    queuedCount,
    userColor,
    sendOperation,
    sendCursor,
  };
}
