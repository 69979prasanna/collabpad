// client/src/hooks/useRoom.js
// The open room: its name and documents, kept live from the server
// (room_open, then `room` updates), and the changes this client can make to
// it. Uses its own socket; documents are joined separately by useCollabSocket.
// createRoom() makes a new, empty room on the server.
import { useCallback, useEffect, useRef, useState } from 'react';

const RETRY_MS = 2000;
const CREATE_TIMEOUT_MS = 8000;

/** Create an empty room. Resolves to null when made, or a message to show. */
export function createRoom(serverUrl, { roomId, name }) {
  return new Promise((resolve) => {
    let ws;
    let done = false;
    const finish = (problem) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (ws) ws.close();
      resolve(problem);
    };
    const timer = setTimeout(() => finish('The server did not answer. Try again.'), CREATE_TIMEOUT_MS);
    try {
      ws = new WebSocket(serverUrl);
    } catch {
      finish('Could not reach the server.');
      return;
    }
    ws.onopen = () => ws.send(JSON.stringify({ type: 'room_create', roomId, name }));
    ws.onmessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data.type === 'room') finish(null);
      else if (data.type === 'error') {
        finish(
          data.code === 'room_exists'
            ? `The room id "${roomId}" is already taken. Pick another.`
            : data.message || 'The room could not be created.'
        );
      }
    };
    ws.onerror = () => finish('Could not reach the server.');
  });
}

export function useRoom(serverUrl, roomId, { onDocAdded, onError } = {}) {
  const [room, setRoom] = useState(null);
  const [firstDocId, setFirstDocId] = useState('');
  const [notFound, setNotFound] = useState(null); // the server's message when the room can't be opened
  const wsRef = useRef(null);
  const onDocAddedRef = useRef(onDocAdded);
  onDocAddedRef.current = onDocAdded;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let ws = null;
    let retry = null;
    let closed = false;
    setRoom(null);
    setNotFound(null);

    const connect = () => {
      try {
        ws = new WebSocket(serverUrl);
      } catch {
        retry = setTimeout(connect, RETRY_MS);
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'room_open', roomId }));
      ws.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (data.type === 'room' && data.room) {
          setRoom(data.room);
          if (typeof data.docId === 'string') setFirstDocId(data.docId);
        } else if (data.type === 'doc_added') {
          if (onDocAddedRef.current) onDocAddedRef.current(data.docId);
        } else if (data.type === 'error') {
          if (data.code === 'room_not_found' || data.code === 'invalid_room_id') {
            setNotFound(data.message || 'Room not found.');
          } else if (onErrorRef.current) {
            onErrorRef.current(data);
          }
        }
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (!closed) retry = setTimeout(connect, RETRY_MS);
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      if (ws) ws.close();
    };
  }, [serverUrl, roomId]);

  const send = useCallback(
    (msg) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify({ roomId: room ? room.roomId : roomId, ...msg }));
      return true;
    },
    [room, roomId]
  );

  return {
    room,
    firstDocId,
    notFound,
    addDoc: (doc) => send({ type: 'room_add_doc', ...doc }),
    renameRoom: (name) => send({ type: 'room_rename', name }),
    renameDoc: (docId, title) => send({ type: 'room_rename_doc', docId, title }),
    removeDoc: (docId) => send({ type: 'room_remove_doc', docId }),
  };
}
