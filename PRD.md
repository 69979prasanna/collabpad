# Product Requirements Document (PRD) — CollabPad

**Document Status**: Active / Baseline  
**Version**: 0.2.0 (Milestone 2 In-Progress)  
**Last Updated**: December 2026  
**Evidence Standard**: Evidence-Based (VERIFIED / REPORTED / PLANNED / UNKNOWN)

---

## 1. Product Vision & Value Proposition

CollabPad is a real-time collaborative text and code workspace built on a Conflict-Free Replicated Data Type (CRDT) engine, a small self-contained Python WebSocket server, crash-resilient persistence, and a React web client. The stack is Python + JavaScript only.

### Core Problem Solved
Traditional collaborative platforms depend on complex third-party SaaS infrastructure, cloud message brokers, or heavy Operational Transformation (OT) servers that require continuous central coordination. CollabPad delivers low-latency, deterministic multi-user collaboration with:
- A self-contained server: one Python process (asyncio + `websockets`), no database, broker, or external service.
- Deterministic conflict resolution via Replicated Growable Array (RGA).
- Resilience to out-of-order networks, abrupt client disconnections, and server restarts.
- The same RGA rules in the server (`server_py/crdt.py`) and the browser (`client/src/engine/engineBridge.js`), kept in step by shared test vectors.

---

## 2. Intended Users & Target Personas

1. **Software Engineers & Technical Teams**: Require low-latency concurrent code editing, line-number gutter synchronization, remote collaborator presence flags, and local edit buffering.
2. **Self-Hosting Developers**: Value a server that runs with just Python 3.11 and one dependency (`websockets`), on Windows or Linux, without Docker, Redis, or a database.
3. **Distributed Systems Researchers**: Inspect and test formal CRDT convergence properties, Lamport logical clocks, out-of-order causal dependency buffering, and tombstone tracking.

---

## 3. Core Use Cases & User Journeys

### UC-1: Real-Time Multi-User Collaborative Editing
- **Journey**: Users open the web client in modern browsers, join the same document room (e.g., `demo`), and edit simultaneously.
- **Outcome**: Every keystroke (insertion or backspace/delete) propagates across all connected peers. Deterministic ordering guarantees that all replicas display the identical text.

### UC-2: Reconnection & Offline Recovery
- **Journey**: A collaborator experiences temporary network disconnects or closes their tab. They continue typing locally while disconnected.
- **Outcome**: The web client buffers outgoing edits. Upon network restoration, the client fetches the authoritative document snapshot, merges missing operations without duplication, flushes queued local edits, and converges.

### UC-3: Durable Workspace Recovery Across Server Restarts
- **Journey**: The server process terminates unexpectedly or is restarted for maintenance.
- **Outcome**: Document snapshots saved to disk are safely reloaded on boot. Active tombstones and character sequences persist intact. No deleted characters reappear ("ghost characters").

---

## 4. Functional Requirements

### 4.1 Core CRDT Engine (RGA)
- **FR-CRDT-01 (Lamport Clocks)**: Maintain a monotonically increasing Lamport logical clock on every replica. Clock must advance on local operations (`tick()`) and synchronize with received operations (`update(remoteClock)`).  
  *Status*: **VERIFIED** (`tests/unit/test_crdt.py`).
- **FR-CRDT-02 (Unique Identity)**: Every character node must have a globally unique `CharId(siteId, clock)`. Site ids are assigned by the server so live clients never share one.  
  *Status*: **VERIFIED** (`server_py/crdt.py`, `server_py/site_ids.py`, `tests/unit/test_site_ids.py`, `tests/api/test_site_id_assignment.py`).
- **FR-CRDT-03 (Deterministic Concurrency)**: Sibling insertions after an identical parent must be ordered deterministically: higher Lamport clock takes precedence; ties are broken by higher `siteId`.  
  *Status*: **VERIFIED** (`tests/unit/test_crdt.py`, `tests/vectors/rga_vectors.json`, `tests/api/test_editing.py`).
- **FR-CRDT-04 (Causal Dependency Buffering)**: Operations arriving before their parent character must be buffered as pending and applied automatically once the parent is inserted.  
  *Status*: **VERIFIED** (`tests/unit/test_crdt.py`, `tests/api/test_editing.py`).
- **FR-CRDT-05 (Deletion via Tombstones)**: Character deletion must mark nodes as deleted (tombstone) rather than removing them from the sequence, preserving causal history for concurrent edits.  
  *Status*: **VERIFIED** (`server_py/crdt.py`, `client/src/engine/engineBridge.js`, `tests/api/test_editing.py`).
- **FR-CRDT-06 (Out-of-Order Deletions)**: If a `DeletionOp` arrives before its target character, it must be buffered in pending deletions and immediately tombstoned upon character insertion.  
  *Status*: **VERIFIED** (`tests/unit/test_crdt.py`, `tests/api/test_editing.py`).
- **FR-CRDT-07 (Operation Idempotency)**: Redelivering duplicate insertions or deletions must be a no-op and never duplicate nodes or alter text.  
  *Status*: **VERIFIED** (`tests/api/test_editing.py`).
- **FR-CRDT-08 (Unicode Characters)**: Support characters made of more than one code unit (such as emojis) without splitting them.  
  *Status*: **PLANNED** (#6). Each node currently holds a single character.
- **FR-CRDT-09 (Engine Parity)**: The Python and JavaScript engines must produce identical results for the same operation streams.  
  *Status*: **VERIFIED** (`tests/vectors/rga_vectors.json`, replayed by `tests/unit/test_crdt.py` and `client/src/engine/engineBridge.test.js`).

### 4.2 Server & WebSocket Relay
- **FR-SRV-01 (WebSocket Transport)**: Serve the JSON protocol over WebSocket using the `websockets` library on asyncio; frames are capped at 1 MiB and binary frames are ignored.  
  *Status*: **VERIFIED** (`server_py/main.py`, `tests/api/test_protocol.py`).
- **FR-SRV-02 (Room Routing & Multi-Tenancy)**: Isolate documents by `docId`. Operations in one room must never broadcast to another room.  
  *Status*: **VERIFIED** (`tests/unit/test_hub.py`, `tests/api/test_protocol.py`).
- **FR-SRV-03 (Non-Echo Broadcasting)**: Server forwards client operations to all other clients in the room, omitting the sender to avoid echo loops.  
  *Status*: **VERIFIED** (`tests/unit/test_hub.py`, `tests/api/test_protocol.py`).
- **FR-SRV-04 (Session Lifecycle & Ephemeral Presence)**: Broadcast join and immediate offline/leave presence notifications when clients connect or disconnect.  
  *Status*: **VERIFIED** (`server_py/hub.py`, `tests/api/test_protocol.py`).
- **FR-SRV-05 (Explicit Room Creation)**: A plain `join` only enters an existing room; `join` with `"create": true` creates it. Invalid or unknown rooms are rejected with `{"type":"error","code":"invalid_room_id"|"room_not_found"}`.  
  *Status*: **VERIFIED** (`server_py/main.py`, `tests/api/test_protocol.py`, `tests/api/test_persistence.py`; #44).
- **FR-SRV-06 (Accounts, Rooms & Roles)**: Authenticated users, room ownership, and access roles.  
  *Status*: **PLANNED** (#43).

### 4.3 Persistence & Storage
- **FR-PST-01 (Repository Interface)**: `FileRepository` providing `save`, `load`, `exists`, and `list_documents`.  
  *Status*: **VERIFIED** (`server_py/repository.py`, `tests/unit/test_repository.py`).
- **FR-PST-02 (Atomic File Replacement)**: Persist snapshots using a temporary `.tmp` file atomically moved over the live file via `os.replace` to prevent file corruption during crashes.  
  *Status*: **VERIFIED** (`server_py/repository.py`, `tests/unit/test_repository.py`, `tests/api/test_persistence.py`).
- **FR-PST-03 (Complete CRDT Snapshotting)**: JSON snapshots must capture docId, title, clock, full character list with parents, values, tombstone flags, and pending deletions.  
  *Status*: **VERIFIED** (`server_py/snapshot.py`, `tests/unit/test_snapshot.py`).
- **FR-PST-04 (Legacy Snapshot Compatibility)**: Loading snapshots created prior to Phase 6 (without `deleted` or `pendingDeletions`) must default `deleted` to false and load successfully.  
  *Status*: **VERIFIED** (`tests/unit/test_snapshot.py`, `tests/api/test_persistence.py`).
- **FR-PST-05 (Batched Persistence)**: Replace per-keystroke synchronous disk writes with batched saves: a changed room is saved at most once per 0.5 s, and immediately when the last user leaves, on an explicit `save`, and on shutdown.  
  *Status*: **VERIFIED** (`server_py/hub.py`, `tests/unit/test_hub.py`; Phase 7, PR #61).

### 4.4 Web Client & User Interface
- **FR-CLI-01 (Code & Text Editor Surface)**: Monospace text surface with dynamic line numbers, scroll synchronization, and tab support.  
  *Status*: **VERIFIED** (`client/src/components/Editor.jsx`).
- **FR-CLI-02 (Live Remote Cursors)**: Real-time visual collaborator flags showing cursor line/column and user tag.  
  *Status*: **VERIFIED** (`client/src/components/Editor.jsx`).
- **FR-CLI-03 (Presence & Activity Log)**: Display active/idle/typing status and room participant list.  
  *Status*: **VERIFIED** (`client/src/components/CollaboratorsPanel.jsx`).
- **FR-CLI-04 (Network Backoff & Edit Buffering)**: Bounded exponential backoff reconnection with jitter (1s–15s) and local offline edit buffering.  
  *Status*: **VERIFIED** (`client/src/hooks/useCollabSocket.js`).
- **FR-CLI-05 (Batch / Paste Operations)**: Send multi-character edits (paste, typing bursts) as batches instead of one message per character.  
  *Status*: **PLANNED** (#4).

---

## 5. Non-Functional Requirements

| Category | Requirement | Target Standard | Current Status |
|---|---|---|---|
| **Correctness** | Strong Eventual Consistency (SEC) | Replicas receiving the same operations in any causal order converge to identical text. | **VERIFIED** (`tests/unit/test_crdt.py`, `tests/api/test_editing.py`, shared vectors) |
| **Durability** | Crash-Safe Snapshot Writing | Zero file truncation on sudden process termination; atomic `.tmp` + `os.replace`. | **VERIFIED** (`server_py/repository.py`, `tests/api/test_persistence.py`) |
| **Performance** | Keystroke Throughput | Web relay must sustain >200 ops/sec without disk I/O bottlenecks. | **UNKNOWN** (no benchmark exists; per-keystroke disk writes were removed in PR #61, but each character is still its own message, #4) |
| **Latency** | Local Edit Echo | Zero local input lag (optimistic local insert/delete before WebSocket dispatch). | **VERIFIED** (`App.jsx`) |
| **Reliability** | Disconnect Recovery | Full snapshot catch-up on reconnect; out-of-order delivery tolerance. | **VERIFIED** (`useCollabSocket.js`, `tests/api/test_persistence.py`) |
| **Security** | Secret Handling | Zero credentials or secret environment tokens in repo, code, or logs. | **VERIFIED** (Audit confirmed no secrets or private keys stored) |
| **Security** | Room Access Control | Document rooms currently open by `docId` without authentication. | **PLANNED** (#43) |
| **Compatibility**| Backward-Compatible Serialization | New versions must load legacy document JSON snapshots without failure. | **VERIFIED** (`tests/unit/test_snapshot.py`, `tests/api/test_persistence.py`) |
| **Portability** | Cross-Platform Server | Server runs on Windows and Linux. | **VERIFIED** (CI runs server tests on Ubuntu and Windows, Python 3.11) |

---

## 6. Explicit Non-Goals

1. **Rich Text / WYSIWYG Formatting**: CollabPad is strictly a plain text and source code collaborative editor. Bold, italics, markdown AST blocks, and embedded media are out of scope.
2. **Arbitrary Distributed Branching & 3-Way Git Merging**: CollabPad maintains an active real-time linear document sequence. Git-style branch diverging and offline merge conflicts lasting days are non-goals.
3. **Third-Party SaaS Relay Services**: No integration with Pusher, Firebase, AWS AppSync, or external message queues. The server must remain fully self-contained.
4. **Multi-Threaded Server Engine**: The server runs on a single asyncio event loop, so rooms and replicas need no locking. Multi-threaded worker pools for networking are an explicit non-goal.

---

## 7. Acceptance Criteria for Critical Features

### AC-1: Character Deletion & Tombstone Convergence (Phase 6)
- Deleting characters emits a `DeletionOp` with `targetId`, `siteId`, and `clock`.
- Remote replicas mark the character as deleted.
- Deleting characters does not remove them from RGA tree traversal, ensuring concurrent insertions after a deleted character converge identically across all replicas.
- Re-applying the same deletion is strictly idempotent.
- Restoring from server reboot preserves all tombstones; deleted characters never ghost back.
- *Status*: **VERIFIED & ACCEPTED** (`tests/api/test_editing.py`, `tests/api/test_persistence.py`).

### AC-2: Batched Disk Persistence (Phase 7)
- Applying an op marks the room dirty without a synchronous disk write per op.
- Edits within 0.5 s (`DocumentHub.save_delay`) share one save.
- Last client disconnect triggers an immediate save.
- An explicit `save` message saves immediately.
- Server shutdown flushes all dirty rooms (`DocumentHub.flush_all`).
- *Status*: **VERIFIED & ACCEPTED** (`server_py/hub.py`, `tests/unit/test_hub.py`; PR #61). The original >200 ops/sec benchmark target has no test (see Section 5).

---

## 8. Capability Matrix

| Feature | Design Document / Plan | Actual Implementation | Evidence Level |
|---|---|---|---|
| Lamport Clock Ordering | `server_py/crdt.py`, `engineBridge.js` | Implemented | **VERIFIED** |
| RGA Concurrent Insertion | `server_py/crdt.py`, `engineBridge.js` | Implemented | **VERIFIED** |
| Out-of-Order Causal Buffer | `server_py/crdt.py`, `engineBridge.js` | Implemented | **VERIFIED** |
| Python/JS Engine Parity | `tests/vectors/rga_vectors.json` | Implemented | **VERIFIED** |
| Python WebSocket Server | `server_py/main.py` | Implemented | **VERIFIED** |
| Server-Assigned Site Ids | `server_py/site_ids.py` | Implemented | **VERIFIED** |
| Room Routing & Isolation | `server_py/hub.py` | Implemented | **VERIFIED** |
| Explicit Room Creation | `server_py/main.py` (#44) | Implemented | **VERIFIED** |
| Ephemeral Presence & Cursors | `server_py/hub.py`, `client/` | Implemented | **VERIFIED** |
| Atomic File Snapshots | `server_py/repository.py` | Implemented | **VERIFIED** |
| RGA Deletions & Tombstones | `server_py/`, `client/` | Implemented | **VERIFIED** |
| Batched Persistence | Phase 7 Plan, `server_py/hub.py` | Implemented (PR #61) | **VERIFIED** |
| >200 ops/sec Throughput Test | Phase 7 Plan | Not implemented | **UNKNOWN** |
| Batch / Paste Optimization | #4 | Not started | **PLANNED** |
| Tombstone Cleanup | #32 | Not started | **PLANNED** |
| Unicode Support | #6 | Not started | **PLANNED** |
| Accounts, Rooms & Roles | #43 | Not started | **PLANNED** |

---

## 9. Open Questions & Unresolved Decisions

1. **Save Delay Fine-Tuning**: Is a 0.5 s batching window right for multi-user high-frequency typing?  
   *Current Decision*: Keep `DEFAULT_SAVE_DELAY = 0.5` in `server_py/hub.py`; it is a constructor parameter, so it can be tuned without code changes elsewhere.
2. **Room Storage Eviction**: The in-memory `DocumentHub.rooms` dict retains rooms indefinitely during server uptime. When should inactive, clean rooms be evicted from memory?  
   *Resolution*: Open.
