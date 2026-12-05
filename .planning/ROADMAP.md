# CollabPad Project Roadmap

> **Stack note (2026-12-05):** Phases 1–5 were originally built in C++ (header-only core, Winsock2 server, WebAssembly bindings). The server was replaced by Python on 2026-11-30 and all C++/WebAssembly code was removed in PR #46 (2026-12-03). Each phase below lists where that functionality lives today and which current tests cover it.

## Milestone 1: Core Foundation & Real-Time Collaboration (v1.0 Baseline)
**Status**: `COMPLETED` (100% Verified)

### Phase 1: Sequential CRDT Engine & Lamport Clock
- **Goal**: Implement baseline character indexing and Lamport timestamp ordering across replicas.
- **Deliverables (today)**:
  - `LamportClock`, `CharId` and `Replica` in `server_py/crdt.py`
  - Equivalent logic (`CharId`, `Sequence`, `EngineBridge`) in `client/src/engine/engineBridge.js`
- **Verification**: Originally a C++ demo (removed in #46). Now `tests/unit/test_crdt.py` and `client/src/engine/engineBridge.test.js`.

### Phase 2: RGA Concurrent Engine & Dependency Buffer
- **Goal**: Eliminate positional race conditions using Replicated Growable Array (RGA) ordering and causal dependency buffering.
- **Deliverables (today)**:
  - `InsertionOp`, `Sequence` and the `Replica` pending-operation buffer in `server_py/crdt.py`
  - The same RGA rules in `client/src/engine/engineBridge.js`
  - Shared parity vectors `tests/vectors/rga_vectors.json`
- **Verification**: Originally a C++ demo (removed in #46). Now `tests/unit/test_crdt.py` (concurrent siblings, delivery-order convergence, out-of-order buffering), the shared vectors in pytest and Vitest, and `tests/api/test_editing.py`.

### Phase 3: WebSocket Server & Room Relay
- **Goal**: WebSocket relay server with room isolation and non-echo broadcasting.
- **Deliverables (today)**:
  - `server_py/main.py` (asyncio + `websockets` server, message dispatch, frame size limit)
  - `server_py/hub.py` (`DocumentHub`: room isolation, presence, non-echo broadcasting)
  - `server_py/site_ids.py` (server-assigned site ids)
- **Verification**: Originally a hand-written Winsock2 server (replaced 2026-11-30). Now `tests/api/test_protocol.py`, `tests/api/test_site_id_assignment.py` and `tests/unit/test_hub.py`.

### Phase 4: Collaborative React Web Application & Live Presence
- **Goal**: Deliver modern dark engineering interface with real-time editor, collaborator cursors, presence, and room switching.
- **Deliverables**:
  - `client/src/App.jsx`, `client/src/index.css`
  - `client/src/components/Editor.jsx` (Gutter line numbering, monospace surface, remote cursors)
  - `client/src/components/Toolbar.jsx`, `Sidebar.jsx`, `CollaboratorsPanel.jsx`
  - `client/src/hooks/useCollabSocket.js` (Throttled cursors, presence heartbeats, bounded backoff)
- **Verification**: Playwright `client/e2e/collab.spec.js` (multi-user typing, collaborators appearing/disappearing, reload restore); client build in CI.

### Phase 5: Durable Persistence & Crash Recovery
- **Goal**: Ensure durable document survival across server reboots and implement missed-operation catch-up.
- **Deliverables (today)**:
  - `server_py/snapshot.py` (JSON snapshot serialization)
  - `server_py/repository.py` (`FileRepository`, atomic `.tmp` -> `.json` via `os.replace`)
  - `client/src/engine/engineBridge.js` (loads server snapshots)
- **Verification**: `tests/unit/test_repository.py`, `tests/unit/test_snapshot.py`, `tests/api/test_persistence.py` (crash + restart, reconnect catch-up). The original WebAssembly bridge from this phase was dropped in #46.

---

## Milestone 2: Production Hardening & Advanced CRDT (v1.1)
**Status**: `IN PROGRESS` (Phases 6–7 completed; no phase currently authorised)

### Phase 6: RGA Deletion & Tombstone Tracking — `COMPLETED`
- **Goal**: Enable cooperative character deletion (backspace/delete) preserving causal order across replicas.
- **Delivered**:
  - Tombstone flag on characters, `DeletionOp` with target `CharId`, pending-deletion buffer, and visible text that skips tombstones — in `server_py/crdt.py` and `client/src/engine/engineBridge.js` (first built in C++, see the historical [plan](phases/06-rga-deletion-tombstones/PLAN.md)).
  - Snapshots carry tombstones and pending deletions; snapshots from before deletion support still load.
- **Verification**: `tests/unit/test_crdt.py`, shared vectors, `tests/api/test_editing.py`, `tests/api/test_persistence.py`, E2E "deletions sync between users".
- **Follow-ups**: #32 (tombstones keep deleted text), #10 (no tombstone GC).

### Phase 7: Asynchronous & Debounced Disk Persistence — `COMPLETED`
- **Goal**: Eliminate synchronous disk rewrites on every keystroke in `DocumentHub`.
- **Delivered (PR #61, `server_py/hub.py`)**:
  - Edits mark a room dirty; one save runs `save_delay` (0.5 s) later via an asyncio timer.
  - Immediate save when the last user leaves, on explicit save, and on shutdown (`flush_all`); a failed save stays dirty and is retried.
  - No write-ahead log (the optional WAL from the original plan was not built).
- **Verification**: `tests/unit/test_hub.py` (burst saved once, leave saves immediately, shutdown flush), `tests/api/test_persistence.py`. Measured: 3,000 deletes in 0.4 s with one disk write (previously ~10 min).

### Phase 8: Batch Operations & Paste Optimization
- **Goal**: Prevent network flooding when users paste multi-line text blocks (remaining half of issue #4).
- **Deliverables**:
  - Add `BatchInsertionOp` / string span insertion to wire protocol.
  - Optimize `Editor.jsx` text diffing to generate single batch operation on paste.
  - Client and server support for atomic multi-character insertion.

### Phase 9: Unicode Support
- **Goal**: Make both engines treat characters the same way so emojis, accented characters and CJK scripts converge (issue #6: the JS engine works in UTF-16 code units, the Python engine in code points).
- **Deliverables**:
  - Agree on one character unit for `CharId`-addressed characters in `server_py/crdt.py` and `engineBridge.js`.
  - Keep snapshot JSON round-tripping full Unicode.
  - Add shared vectors and tests for concurrent typing of multi-unit glyphs and emojis.

### Phase 10: Concurrency, Limits & Security Hardening
- **Goal**: Harden the Python asyncio server for untrusted clients and add access control.
- **Deliverables** (tracked in #42):
  - Validate sender identity and payloads (#2); authentication and Origin checks (#3).
  - Rate and resource limits per connection, room and file (#17, #37).
  - Unguessable room ids (#33), TLS/WSS (#34), non-self-asserted identity (#35), recovery and audit trail (#36).
  - Real rooms with accounts, roles and invites (epic #43).
