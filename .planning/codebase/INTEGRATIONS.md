# External Integrations & Protocols

> Last mapped: 2026-12-05.

## Network & Wire Protocol Overview

The client and server talk over a plain WebSocket (`ws://`, no TLS yet: #34) carrying JSON text frames. The server uses the Python `websockets` library; there is no message broker or database. Documents are stored as JSON files on local disk.

```
+-------------------------------------------------------------+
|        Web Client (React + JS RGA engine, engineBridge.js)   |
+-------------------------------------------------------------+
                              |
                              | WebSocket (ws://, JSON text frames)
                              | URL: VITE_WS_URL or ws://127.0.0.1:8080
                              v
+-------------------------------------------------------------+
|        Python server (server_py/main.py, asyncio)            |
|        - CollabServer: per-connection handler + dispatch     |
|        - DocumentHub: rooms, relay, presence, batched saves  |
|        - SiteIdAllocator: server-assigned site ids           |
+-------------------------------------------------------------+
             |                                   |
             | apply op                          | snapshot I/O
             v                                   v
+---------------------------+     +--------------------------------------+
|  crdt.Replica (site 0)    |     |  FileRepository                      |
|  RGA in memory per room   |     |  data/documents/<docId>.json         |
+---------------------------+     |  atomic .tmp -> os.replace           |
                                  +--------------------------------------+
```

---

## 1. WebSocket Transport

- Server: `websockets.asyncio.server.serve(handler, host, port, max_size=1 MiB)`; listens on `0.0.0.0:<port>` (default 8080). Frames over 1 MiB close the connection.
- Binary frames are ignored; invalid JSON, messages without a `type`, unknown types, messages sent before `join`, and `op`/`cursor`/`presence` whose `docId` differs from the session's room are logged and ignored.
- No authentication, Origin check or TLS (#3, #34).

---

## 2. Application-Level JSON Message Protocol

Message types: `join`, `joined`, `op`, `cursor`, `presence`, `sync_req`, `load`, `sync`, `save`, `saved`, `error`. The protocol is not versioned (#16).

#### `join` (Client -> Server)
Sent when the socket opens. `docId` must match `^[A-Za-z0-9_-]{1,64}$`. A plain join only enters an existing room; `"create": true` creates it if needed (#44, PR #48). `siteId` is a request; the server decides.
```json
{ "type": "join", "docId": "demo", "siteId": 1004, "name": "Engineer-1004", "create": true }
```

#### `joined` (Server -> Client)
Confirms the room and carries the server-assigned `siteId` and the full snapshot.
```json
{
  "type": "joined",
  "docId": "demo",
  "sessionId": 1,
  "siteId": 1004,
  "title": "demo",
  "clock": 12,
  "snapshot": {
    "docId": "demo",
    "title": "demo",
    "clock": 12,
    "characters": [
      { "id": { "siteId": 1004, "clock": 1 }, "afterId": { "siteId": 0, "clock": 0 }, "value": "H", "deleted": false }
    ],
    "pendingDeletions": []
  }
}
```

#### `error` (Server -> Client)
Sent when a join is rejected; the session stays in its current room (if any).
```json
{ "type": "error", "code": "room_not_found", "message": "Room not found.", "docId": "typo" }
```
Codes: `invalid_room_id`, `room_not_found`.

#### Site id assignment (`server_py/site_ids.py`)
- Ids start at 1000 and come from a counter persisted in `<dataDir>/site-ids.state`; they are never reused, even across restarts.
- A client keeps its requested id only if this server issued it and no other live connection holds it; otherwise it gets a fresh one.
- The client adopts the id from `joined` before sending anything (edits made before the first `joined` still use a provisional id: #15).

#### `op` (Client -> Server -> other clients)
One character per message (#4). The server applies it to the room replica, schedules a save, and relays the raw message unchanged to every other session in the room (no echo). The sender's identity is not validated (#2).

Insert:
```json
{
  "type": "op", "docId": "demo", "siteId": 1004,
  "op": { "id": { "siteId": 1004, "clock": 2 }, "afterId": { "siteId": 1004, "clock": 1 }, "value": "e" }
}
```
Delete (tombstone):
```json
{
  "type": "op", "docId": "demo", "siteId": 1004,
  "op": { "type": "delete", "siteId": 1004, "clock": 3, "targetId": { "siteId": 1004, "clock": 2 } }
}
```

#### `sync_req` / `load` (Client -> Server) and `sync` (Server -> Client)
Either request returns the room's current snapshot:
```json
{ "type": "sync", "docId": "demo", "snapshot": { "docId": "demo", "title": "demo", "clock": 45, "characters": [], "pendingDeletions": [] } }
```

#### `save` (Client -> Server) and `saved` (Server -> Client)
Forces an immediate save of the session's room.
```json
{ "type": "saved", "docId": "demo", "status": "ok" }
```

#### `cursor` (Client -> Server -> other clients)
Relayed unchanged. Throttled to one per 45 ms on the client.
```json
{ "type": "cursor", "docId": "demo", "siteId": 1004, "name": "Engineer-1004", "color": "#6366f1",
  "cursor": { "line": 4, "col": 12, "index": 78 }, "status": "editing" }
```

#### `presence` (Client -> Server -> other clients)
Sent after `joined` and every 8 s. The server tracks `editing`/`idle` status. When a session leaves, the server broadcasts:
```json
{ "type": "presence", "docId": "demo", "siteId": 1004, "name": "Engineer-1004", "status": "offline", "event": "leave" }
```

---

## 3. Storage & Persistence

### `FileRepository` (`server_py/repository.py`)
- Methods: `save(snapshot) -> bool`, `load(doc_id) -> DocumentSnapshot | None`, `exists(doc_id) -> bool`, `list_documents() -> list[str]`.
- Directory: `data/documents/` by default (second CLI argument overrides it). Created on demand.
- File naming: `<dataDir>/<docId>.json`, characters outside `[A-Za-z0-9_-]` replaced by `_`.
- Atomic write: JSON to `<docId>.tmp`, then `os.replace` over `<docId>.json`; on error the temp file is removed and `False` returned.
- Loading tolerates stray non-UTF-8 bytes and raw control characters in older files, and snapshots written before deletion support (no `deleted` / `pendingDeletions` fields).

### Save batching (`server_py/hub.py`, PR #61)
- An op marks the room dirty and schedules one save after `save_delay` (0.5 s); further ops in that window share the write.
- Dirty rooms are also saved immediately when a session leaves, on an explicit `save`, and for every room on shutdown (`flush_all`).

### Client-side storage
- `localStorage`: document list (`collabpad_documents`, #14) and theme (`collabpad_theme`).
- `sessionStorage`: this tab's site id (`collabpad_site_id`).

---

## 4. Web Dev Server & Cloudflare Tunnel

- `client/vite.config.js`: port `3000`, `allowedHosts` includes `*.trycloudflare.com` for sharing a dev server through a Cloudflare Tunnel. There is no production deployment setup yet (#49).
- The client's WebSocket URL is set at build/dev time with `VITE_WS_URL`.
