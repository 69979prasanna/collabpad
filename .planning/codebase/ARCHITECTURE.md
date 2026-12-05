# System Architecture

> Last mapped: 2026-12-05.

C++ and WebAssembly were removed in #46; the project is Python + JavaScript only.

## Architecture Overview

CollabPad is a collaborative text editor built on the **Replicated Growable Array (RGA)** CRDT. Every browser runs a JavaScript RGA replica; a single-process Python asyncio WebSocket server relays messages between clients in the same room, keeps an authoritative replica per room and persists it to JSON files.

```
+-----------------------------------------------------------------------------+
|                               CollabPad Client                              |
|   +----------------------------------+    +------------------------------+   |
|   |        React 18 Frontend         |    |   engineBridge.js            |   |
|   |  - App.jsx (text diff -> ops)    |--->|   JavaScript RGA replica     |   |
|   |  - Editor / Sidebar / Toolbar    |    |   (EngineBridge, Sequence)   |   |
|   |  - CollaboratorsPanel            |    +------------------------------+   |
|   +----------------+-----------------+                                      |
|                    v                                                        |
|   +----------------------------------------------------------------+        |
|   |                    useCollabSocket hook                         |        |
|   | - Bounded exponential backoff    - Offline op queue             |        |
|   | - 8 s presence heartbeat         - Cursor throttle (45 ms)      |        |
|   +-------------------------------+--------------------------------+        |
+-----------------------------------|-----------------------------------------+
                                    | WebSocket, JSON text frames
                                    v
+-----------------------------------------------------------------------------+
|                  CollabPad server (Python, asyncio + websockets)            |
|   +---------------------------------------------------------------------+   |
|   |  main.py: CollabServer.handler (one coroutine per connection)        |   |
|   |  - join validation / create, site id assignment, message dispatch    |   |
|   +-----------------------------------+---------------------------------+   |
|                                       v                                     |
|   +---------------------------------------------------------------------+   |
|   |  hub.py: DocumentHub                                                 |   |
|   |  - rooms: dict[docId, DocumentRoom]                                  |   |
|   |  - non-echo relay via websockets.broadcast                           |   |
|   |  - per-room Replica(site 0), debounced saves                         |   |
|   +---------------------+-----------------------------+-----------------+   |
+-------------------------|-----------------------------|---------------------+
                          v                             v
          +-------------------------------+   +--------------------------------+
          |  crdt.py (RGA engine)         |   |  repository.py + snapshot.py   |
          |  - (clock, siteId) ordering   |   |  - FileRepository (atomic JSON)|
          |  - pending insert/delete bufs |   |  - data/documents/<docId>.json |
          +-------------------------------+   +--------------------------------+
```

---

## 1. CRDT Model: RGA

The same algorithm is implemented twice: `server_py/crdt.py` and `client/src/engine/engineBridge.js`. The shared vectors in `tests/vectors/rga_vectors.json` keep them identical.

### Identifiers (`CharId`)
- `(siteId, clock)`: `siteId` is assigned by the server (`site_ids.py`), `clock` is a Lamport timestamp.
- Root `CharId(0, 0)` is the start-of-document boundary.
- Total order: `clock` ascending, then `siteId` ascending.

### Nodes (`Character`)
- `id`, `afterId` (the node it was inserted after), `value` (a single character), `is_deleted` / `isDeleted` (tombstone flag).
- Deleted characters stay in the sequence as tombstones so positions remain stable; they are hidden from the visible text (#10, #32).

### Sibling ordering (`Sequence.find_insert_index` / `findInsertIndex`)
1. Start just after `afterId` (or at index 0 for root).
2. Walk forward while the node is in `afterId`'s subtree; find the direct child of `afterId` on its ancestor path.
3. If the new id is greater than that sibling, insert before the sibling's branch; otherwise skip it.
4. Stop when leaving the subtree. All replicas converge regardless of arrival order.

The Python `Sequence` keeps an id -> node dict for O(1) lookups; the JavaScript `Sequence` scans its array (#11).

### Causal buffering (`Replica` / `EngineBridge`)
- An insert whose `afterId` is unknown goes into `pending_operations` / `pendingOps`; after every successful insert, pending inserts are retried until no more progress.
- A delete whose target is unknown goes into `pending_deletions` / `pendingDeletions` and is applied when the target arrives. Pending deletions are saved in snapshots.
- Re-applying a known insert or delete is a no-op (idempotent).

---

## 2. Server Architecture & Concurrency Model

### Single asyncio event loop
- `python server_py/main.py [port] [dataDir]` runs `websockets.asyncio.server.serve` on `0.0.0.0:<port>` with a 1 MiB frame limit.
- Each connection gets a `Session` and a handler coroutine; all room state lives on one event loop, so no locking is needed.
- On shutdown (`Ctrl+C`) `DocumentHub.flush_all()` saves every dirty room.

### Rooms (`DocumentHub`)
- `open_room(doc_id, create)` loads a room from storage or, only if `create` is true, makes a new one and saves it. A plain `join` of a missing room returns `room_not_found` (#44, PR #48).
- Each `DocumentRoom` holds `doc_id`, `title`, a `Replica(0)`, its `sessions`, `collaborators` (site id, name, color, status), `is_dirty` and a pending `save_handle`.
- Room isolation: messages for room A are only sent to sessions in room A.
- Non-echo relay: `op`, `cursor` and `presence` are forwarded unchanged to every other session in the room.
- Rooms are never unloaded from memory (#12).

### Persistence
- `_persist` marks the room dirty and schedules a save `save_delay` (0.5 s) later; ops in that window share one write (PR #61).
- Saves also happen when a session leaves a dirty room, on an explicit `save` message, and on shutdown.
- `FileRepository` writes `<docId>.tmp` and replaces `<docId>.json` with `os.replace`.

### Site ids (`SiteIdAllocator`)
- The server is the authority on site ids so two live clients never mint the same character id. Ids start at 1000, are persisted in `<dataDir>/site-ids.state` and are never reused.

---

## 3. Client Architecture

### Component Hierarchy
```
App.jsx (site id, active room, documents list, theme, text diffing, engine lifecycle)
├── Background3D.jsx (decorative backdrop)
├── Toolbar.jsx (title, connection status, collaborator count, invite)
├── (persistence / room error banners)
├── <div className="app-body">
│   ├── Sidebar.jsx (documents, create / join room)
│   ├── <main className="editor-workspace">
│   │   ├── EngineStatusBanner.jsx (engine label, character count, queued ops)
│   │   └── Editor.jsx (line gutter, text surface, remote cursor flags)
│   └── CollaboratorsPanel.jsx (self card, collaborators, activity feed)
└── ShareModal.jsx (room link)
```

### Engine (`engineBridge.js`)
- `EngineBridge` exposes `localInsertAfter`, `localInsertAtBeginning`, `localDelete`, `localDeleteAt`, `applyOperation`, `applyDelete`, `getText`, `getIdAt`, `findIndex`, `size`, `visibleSize`, `loadSnapshot`, `mergeSnapshot`, `setSiteId`.
- `App.jsx` compares old and new textarea text (common prefix/suffix) and emits one delete op per removed character and one insert op per added character (#4).

### Rooms in the client
- Room ids follow the server rule `^[A-Za-z0-9_-]{1,64}$`; the room comes from the `?room=` URL parameter (default `demo`).
- New rooms get a random id from `crypto.getRandomValues` (`doc-<12 hex>`) and are joined with `create: true`; other rooms use a plain join and fall back to the last joined room on `error`.

### Network resilience (`useCollabSocket.js`)
- **Backoff**: starts at 1000 ms, next delay `x1.8` plus 0-400 ms jitter, capped at 15 000 ms; reset on connect.
- **Offline queue**: ops made while disconnected are kept in `offlineQueueRef` (memory only) and flushed after the next `joined`.
- **Join handling**: adopts the server-assigned `siteId`, loads the snapshot from `joined`, flushes the queue, then announces presence.
