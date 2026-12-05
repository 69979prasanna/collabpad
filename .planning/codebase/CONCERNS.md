# Technical Concerns & Future Considerations

> Last mapped: 2026-12-05. Each concern is tracked as a GitHub issue; the issue is the source of truth for status and discussion.

## Technical Debt & Known Limitations

This document lists known limitations, performance bottlenecks, technical debt and risks in the current Python server and JavaScript client.

---

## 1. CRDT

### Tombstones are never removed (#10, #32)
- Deleted characters stay in the sequence (`is_deleted` / `isDeleted`) forever, are saved to disk and are sent to every client in each snapshot. Documents only grow, and "deleted" text is still readable by anyone in the room.

### Unicode handling (#6)
- Characters are stored one per node. The browser splits text into UTF-16 code units, while the Python server keeps the first code point of each `value`, so characters outside the Basic Multilingual Plane (e.g. emoji) are handled differently by each side.

### JavaScript engine lookups are O(n) (#11)
- `Sequence` in `engineBridge.js` scans its array for `contains`, `getParentId`, `markDeleted` etc. The Python engine already uses an id -> node dict.

### Provisional site id before `joined` (#15)
- `App.jsx` starts with a random 100-999 site id from `sessionStorage`; edits made before the server assigns the real id use that provisional id.

---

## 2. Server & Performance

### One message per character (#4)
- `App.jsx` sends one `op` per inserted or deleted character, so a paste or large delete produces many messages. Disk writes are now batched (at most one save per room per 0.5 s, PR #61), but the per-character network traffic remains.

### Full snapshot on every join and reconnect (#9)
- `joined` always carries the whole document, tombstones included.

### Rooms never unloaded (#12)
- `DocumentHub.rooms` keeps every opened room in memory for the life of the process.

### Orphaned `.tmp` files and silent save failures (#13)
- A failed save is logged on the server but the client is not told unless it sent an explicit `save`.

### No rate limiting or resource limits (#17, #37)
- Only the 1 MiB frame limit exists; there are no limits on connections, rooms, messages per second or files.

---

## 3. Client & Frontend

### Server URL (#8)
- The WebSocket URL comes from `VITE_WS_URL`, falling back to `ws://127.0.0.1:8080`.

### Document list only in `localStorage` (#14)
- The sidebar's document list is per browser; the server has no API to list documents.

### Volatile offline queue
- Ops made while disconnected live only in `offlineQueueRef` (memory) and are lost on reload.

### Other client issues
- Native undo/redo breaks with collaborative edits (#7); remote cursor flags ignore scrolling and line wrapping (#5); the editor is editable before the document has loaded (#51); `App.jsx` and `index.css` are monoliths (#25).

---

## 4. Security & Access Control

- **No authentication or Origin check (#3)**: any client or website that can reach the port can read and edit every room.
- **No sender validation (#2)**: the server relays `op`/`cursor`/`presence` without checking the claimed `siteId` or name; identity is self-asserted (#35).
- **Guessable room ids (#33)**: new rooms get random ids in the client, but the default and older rooms are easy to guess and ids are still chosen client-side.
- **Plain `ws://` (#34)**: no transport encryption.
- **Dev server exposed, no production setup (#49)**: sharing is done through the Vite dev server and Cloudflare Tunnel.
- **Rooms, accounts, roles and invites (#43)**: epic for real access control. Hardening roadmap: #42.

---

## 5. Repository & Tooling

- `server_py/` is not packaged and dependencies are not pinned (#23); no linting, formatting or type checking (#22).
- Print-based logging, no health or metrics endpoints (#24).
- The protocol is undocumented and unversioned (#16).

---

## Technical Debt Priority Matrix

| Priority | Issue | Location | Impact |
|---|---|---|---|
| **HIGH** | No authentication / Origin check (#3), no sender validation (#2) | `server_py/main.py`, `server_py/hub.py` | Anyone reachable can read, edit or impersonate |
| **HIGH** | Tombstones keep deleted text (#32) | `server_py/crdt.py`, `client/src/engine/engineBridge.js` | Deleted text is retained and shared |
| **HIGH** | One message per character (#4) | `client/src/App.jsx` | Network load on paste / bulk delete |
| **HIGH** | Guessable room ids (#33), plain `ws://` (#34), exposed dev server (#49) | client, deployment | Documents can be found and read |
| **MEDIUM** | Unicode handled differently per engine (#6) | both engines | Divergence on non-BMP characters |
| **MEDIUM** | O(n) JS lookups (#11) | `client/src/engine/engineBridge.js` | Slow on large documents |
| **MEDIUM** | Document list only in `localStorage` (#14) | `client/src/App.jsx` | Documents not discoverable across browsers |
| **MEDIUM** | No rate limits (#17, #37) | `server_py/` | Resource exhaustion |
| **LOW** | Tombstones never GC'd (#10), rooms never unloaded (#12) | `server_py/hub.py`, both engines | Memory and file growth |
| **LOW** | Provisional site id before `joined` (#15) | `client/src/App.jsx` | Rare id mix-ups on early edits |
