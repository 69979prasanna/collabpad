# Requirements & Traceability Matrix

> **Stack note (2026-12-05):** CollabPad is Python + JavaScript only. Requirements first verified against the C++ server, C++ demos or WebAssembly build (all removed in PR #46) now point at the current Python/JS code and tests; requirements that only made sense for C++/WebAssembly are marked dropped.

## Status Legend
- `[x]` **Completed**: Built, verified, and passing tests.
- `[ ]` **Planned**: Scheduled for upcoming milestone phases.
- `[?]` **Backlog / Proposed**: Architectural considerations for future releases.
- `[-]` **Dropped**: No longer applicable; reason given.

---

## 1. Core CRDT Engine (RGA)

| ID | Requirement | Status | Verification & Target |
|---|---|---|---|
| **CRDT-01** | Lamport logical clock synchronization on each local and remote operation. | `[x]` | `tests/unit/test_crdt.py` |
| **CRDT-02** | Globally unique `CharId(siteId, clock)` assigned to every character; site ids assigned by the server. | `[x]` | `server_py/crdt.py`, `server_py/site_ids.py`; `tests/unit/test_site_ids.py`, `tests/api/test_site_id_assignment.py` |
| **CRDT-03** | Deterministic RGA sibling ordering for concurrent insertions after identical parents. | `[x]` | `tests/unit/test_crdt.py`, shared vectors `tests/vectors/rga_vectors.json` |
| **CRDT-04** | Causal dependency buffer holding out-of-order operations until parent arrives. | `[x]` | `tests/unit/test_crdt.py`, `tests/api/test_editing.py` |
| **CRDT-05** | JSON serialization and deserialization of complete document snapshots. | `[x]` | `tests/unit/test_snapshot.py`, `tests/unit/test_crdt.py` |
| **CRDT-06** | Operation idempotency preventing duplicate node generation on repeated deliveries. | `[x]` | `tests/unit/test_crdt.py`, `tests/api/test_editing.py` |
| **CRDT-07** | Deletion operations using tombstones (`isDeleted`) preserving causal ordering. | `[x]` | Phase 6: `tests/unit/test_crdt.py`, `tests/api/test_editing.py`, `tests/api/test_persistence.py` (open: #32, #10) |
| **CRDT-08** | Consistent Unicode handling across the Python and JS engines. | `[ ]` | Milestone 2 (Phase 9, issue #6) |
| **CRDT-09** | Python and JavaScript engines produce identical results for the same operations. | `[x]` | Shared vectors run by `tests/unit/test_crdt.py` and `client/src/engine/engineBridge.test.js` |

---

## 2. Server & WebSocket Relay

| ID | Requirement | Status | Verification & Target |
|---|---|---|---|
| **SRV-01** | Standards-compliant WebSocket handshake. | `[x]` | Provided by the `websockets` library (`server_py/main.py`); exercised by every test in `tests/api`. Originally a custom C++ RFC 6455/SHA-1 implementation. |
| **SRV-02** | WebSocket frame handling with a per-frame size limit; binary frames ignored. | `[x]` | `tests/api/test_protocol.py` (oversized frame, binary frames) |
| **SRV-03** | Non-blocking single-threaded I/O multiplexing. | `[x]` | Python asyncio event loop (`server_py/main.py`, `hub.py`). Originally a Winsock2 `select()` loop. |
| **SRV-04** | Document room multi-tenancy and strict isolation between rooms. | `[x]` | `tests/api/test_protocol.py`, `tests/unit/test_hub.py` |
| **SRV-05** | Non-echo message fanout (broadcasting to peers excluding sender). | `[x]` | `tests/api/test_protocol.py`, `tests/unit/test_hub.py` |
| **SRV-06** | Session lifecycle tracking with instant leave/offline broadcast on disconnect. | `[x]` | `tests/api/test_protocol.py`, `tests/unit/test_hub.py` |
| **SRV-07** | Connection, room and message limits for many concurrent clients. | `[ ]` | Milestone 2 (Phase 10: #17, #37). The original 64-socket `FD_SETSIZE` limit was C++-specific and no longer applies. |
| **SRV-08** | Authentication / token-based room authorization. | `[ ]` | Milestone 2 (Phase 10: #3, #42, epic #43) |
| **SRV-09** | Joining an unknown room returns an error instead of creating it. | `[x]` | PR #48 (issue #44); `tests/api/test_protocol.py`, E2E |

---

## 3. Persistence & Storage

| ID | Requirement | Status | Verification & Target |
|---|---|---|---|
| **PST-01** | Decoupled repository interface (the hub accepts any repository; tests pass fakes). | `[x]` | `server_py/hub.py`, `tests/fakes.py` |
| **PST-02** | File-backed repository (`FileRepository`) writing persistent JSON snapshots. | `[x]` | `server_py/repository.py`; `tests/unit/test_repository.py` |
| **PST-03** | Atomic temporary-file replacement (`.tmp` -> `.json` via `os.replace`). | `[x]` | `tests/unit/test_repository.py` |
| **PST-04** | Automatic document recovery across server termination and restart. | `[x]` | `tests/api/test_persistence.py` |
| **PST-05** | Asynchronous / debounced disk persistence. | `[x]` | Phase 7, PR #61: `tests/unit/test_hub.py`, `tests/api/test_persistence.py`. An append-only write log (WAL) was not built. |

---

## 4. Web Client & User Experience

| ID | Requirement | Status | Verification & Target |
|---|---|---|---|
| **CLI-01** | Modern dark engineering UI with custom design tokens. | `[x]` | `client/src/index.css` |
| **CLI-02** | Monospace editor surface with dynamic line numbering and scroll lock. | `[x]` | `client/src/components/Editor.jsx` |
| **CLI-03** | Multi-document workspace switching and direct room joining. | `[x]` | `client/src/components/Sidebar.jsx`; E2E |
| **CLI-04** | Real-time collaborator cursor tracking with name badges and unique colors. | `[x]` | `client/src/components/Editor.jsx` |
| **CLI-05** | Presence indicators (Active / Typing / Idle) and activity feed stream. | `[x]` | `client/src/components/CollaboratorsPanel.jsx`; E2E |
| **CLI-06** | Throttled cursor transmission (45ms–50ms) to prevent network saturation. | `[x]` | `client/src/hooks/useCollabSocket.js` |
| **CLI-07** | Bounded exponential backoff reconnection with jitter (1s–15s). | `[x]` | `client/src/hooks/useCollabSocket.js` |
| **CLI-08** | Offline operation buffer flushed automatically on connection re-establishment. | `[x]` | `client/src/hooks/useCollabSocket.js` |
| **CLI-09** | Batch operations for multi-character text paste handling. | `[ ]` | Milestone 2 (Phase 8, issue #4) |

---

## 5. Client Engine (formerly "WebAssembly & Bridge")

| ID | Requirement | Status | Verification & Target |
|---|---|---|---|
| **WASM-01** | Emscripten Embind exports for `CharId`, `InsertionOp`, `Sequence`, `Replica`. | `[-]` | Dropped: WebAssembly build removed in PR #46 (issue #30). |
| **WASM-02** | Dual-mode frontend bridge automatically detecting WebAssembly availability. | `[-]` | Dropped: single JavaScript engine since PR #46. |
| **WASM-03** | JavaScript RGA engine with identical ordering rules to the server. | `[x]` | `client/src/engine/engineBridge.js`; `engineBridge.test.js` + shared vectors |
| **WASM-04** | Visual engine status indicator. | `[x]` | `client/src/components/EngineStatusBanner.jsx` (shows the JavaScript RGA engine and queued ops) |

---

## Traceability & Coverage Matrix

| Requirement Cluster | Code Locations | Automated Tests |
|---|---|---|
| CRDT Algorithm | `server_py/crdt.py`, `client/src/engine/engineBridge.js` | `tests/unit/test_crdt.py`, `engineBridge.test.js`, `tests/vectors/rga_vectors.json` |
| Server Networking | `server_py/main.py` | `tests/api/test_protocol.py`, `tests/api/test_editing.py` |
| Room Routing & Isolation | `server_py/hub.py` | `tests/unit/test_hub.py`, `tests/api/test_protocol.py` |
| Site Ids | `server_py/site_ids.py` | `tests/unit/test_site_ids.py`, `tests/api/test_site_id_assignment.py` |
| Storage & Recovery | `server_py/repository.py`, `server_py/snapshot.py`, `server_py/hub.py` | `tests/unit/test_repository.py`, `tests/unit/test_snapshot.py`, `tests/unit/test_hub.py`, `tests/api/test_persistence.py` |
| Frontend React & Sockets | `client/src/` | `client/e2e/collab.spec.js` (Playwright), client build in CI |

All of the above run in GitHub Actions CI (`.github/workflows/ci.yml`) for pull requests into `staging` and `main`: server tests on Ubuntu and Windows, client unit tests and build, and E2E on Node 22.
