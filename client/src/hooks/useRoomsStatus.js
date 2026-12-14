// client/src/hooks/useRoomsStatus.js
// Each room's name, document count and who is in it right now, for the home screen.
// Opens its own socket that never joins a room (so this tab is not counted as
// an editor) and asks the server with `rooms_status` every few seconds.
import { useEffect, useRef, useState } from 'react';

const REFRESH_MS = 5000;
const RETRY_MS = 3000;

export function useRoomsStatus(serverUrl, roomIds) {
  const [rooms, setRooms] = useState([]);
  const [online, setOnline] = useState(false);
  const idsRef = useRef(roomIds);
  idsRef.current = roomIds;

  useEffect(() => {
    let ws = null;
    let refresh = null;
    let retry = null;
    let closed = false;

    const ask = () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'rooms_status', roomIds: idsRef.current }));
      }
    };

    const connect = () => {
      try {
        ws = new WebSocket(serverUrl);
      } catch {
        retry = setTimeout(connect, RETRY_MS);
        return;
      }
      ws.onopen = () => {
        setOnline(true);
        ask();
        refresh = setInterval(ask, REFRESH_MS);
      };
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'rooms_status' && Array.isArray(data.rooms)) setRooms(data.rooms);
        } catch {
          // not for us
        }
      };
      ws.onclose = () => {
        clearInterval(refresh);
        setOnline(false);
        if (!closed) retry = setTimeout(connect, RETRY_MS);
      };
    };

    connect();
    return () => {
      closed = true;
      clearInterval(refresh);
      clearTimeout(retry);
      if (ws) ws.close();
    };
  }, [serverUrl]);

  return { rooms, online };
}
