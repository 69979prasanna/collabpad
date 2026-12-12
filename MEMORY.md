# Project Memory & Architectural Knowledge (MEMORY.md)

**Status**: Active  
**Repository**: CollabPad  
**Last Updated**: December 2026  
**Scope**: Durable institutional knowledge, key decisions, verified commands, resolved bugs, and repository constraints.

---

## 1. Confirmed Architectural Decisions (ADRs)

> Note: ADR-02, ADR-03, ADR-04 and ADR-06 were written when the server and core engine were C++. They are kept as history; ADR-07 records the current Python + JavaScript architecture that supersedes them.

### ADR-01: Replicated Growable Array (RGA) CRDT
- **Decision**: Use an RGA sequence structure with deterministic `(Lamport clock, siteId)` ordering rather than Logoot, LSEQ, or Operational Transformation (OT).
- **Rationale**: Completely eliminates central coordination and lock contention; guarantees Strong Eventual Consistency across arbitrary network latency and reorderings.
- **Current state**: Still in force. Implemented in `server_py/crdt.py` and `client/src/engine/engineBridge.js`.

### ADR-02: Zero Third-Party C++ Server Core (Superseded by ADR-07)
- **Decision**: Implement RFC 6455 framing, masking, and SHA-1 hashing natively on Winsock2 with a single-threaded non-blocking `select()` event loop.
- **Rationale**: Avoids MinGW POSIX thread model defects (`<thread>`, `<mutex>` runtime crashes in standard MinGW builds), eliminates external dependencies (Boost.Beast, OpenSSL), and produces a compact single-binary executable (`collabpad_server.exe`).
- *(Historical: the C++ server was replaced by the Python server on 2026-11-30 and its code removed in #46. The single-threaded design survives as one asyncio event loop in `server_py/`.)*

### ADR-03: Dual-Mode Frontend Execution (Superseded by ADR-07)
- **Decision**: Provide both a C++ WebAssembly engine (via Emscripten Embind) and an identical native JavaScript RGA fallback in `client/src/engine/engineBridge.js`.
- **Rationale**: Enables zero-setup frontend development and live browser previews without requiring local Emscripten SDK installation, while granting full native execution performance when WebAssembly binaries are present.
- *(Historical: the WASM bindings were removed in #46. The client now runs only the JavaScript engine in `client/src/engine/engineBridge.js`.)*

### ADR-04: Atomic Temporary-File Snapshot Persistence
- **Decision**: Persist document state by writing to `<docId>.json.tmp` first, followed by atomic replacement via Win32 `MoveFileExA(..., MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)`.
- **Rationale**: Prevents document corruption, half-written files, or JSON syntax truncation during sudden process kills, OS reboots, or concurrent crashes.
- *(Historical: written for the C++ server. The decision still holds; `server_py/repository.py` now writes `<docId>.tmp` and replaces `<docId>.json` with `os.replace`.)*

### ADR-05: Tombstone-Based Deletion Tracking
- **Decision**: Retain deleted characters in the sequence with a deleted flag (tombstone) rather than splicing them out.
- **Rationale**: Splicing deleted nodes breaks RGA parent traversal for concurrent operations inserted after the deleted character, causing replicas to diverge. Tombstones preserve the causal tree structure while `get_text()` / `getIdAt()` filter them out visually.
- **Current state**: Still in force in both engines. Tombstones are never cleaned up yet (#32).

### ADR-06: Event-Loop-Driven Debounced Persistence (Phase 7)
- **Decision**: Adopt a single-threaded periodic flush (`flushDirty`) triggered by the existing 100ms `select()` loop in `WebSocketServer`, bounded by a 1,000ms idle delay and 3,000ms maximum flush interval, combined with immediate flush on room vacancy.
- **Rationale**: Avoids multi-threaded synchronization complexities in MinGW while eliminating 99.5% of disk I/O overhead on the WebSocket event path.
- *(Historical: planned for the C++ server and never implemented there. The goal was delivered in the Python server by PR #61: `DocumentHub` in `server_py/hub.py` saves a changed room at most once per 0.5 s via `loop.call_later`, and immediately when the last user leaves, on an explicit `save`, and on shutdown.)*

### ADR-07: Python + JavaScript Only (2026-11-30 / 2026-12-03)
- **Decision**: Port the WebSocket server from C++ to Python 3.11 (asyncio + `websockets`, in `server_py/`) on 2026-11-30, then remove all C++ and WebAssembly code (`core/`, `server/`, `wasm/`, `CMakeLists.txt`) in PR #46 (merged 2026-12-03). The project is Python + JavaScript only.
- **Rationale**: One small cross-platform server that CI tests on Ubuntu and Windows, no native toolchain, and only two CRDT implementations to keep in step (`server_py/crdt.py`, `client/src/engine/engineBridge.js`), checked by the shared vectors in `tests/vectors/rga_vectors.json`.

---

## 2. Important Resolved Bugs & Lessons Learned

### 1. Ghost Character Reappearance Bug (Resolved in Phase 6)
- **Problem**: When a character was deleted, previous implementations spliced it from the vector. Upon server reload or when concurrent operations referenced that character as `afterId`, the character would either fail to be found or cause incorrect positioning, and snapshots could resurrect deleted characters.
- **Fix**: Implemented tombstones and out-of-order deletion buffering (`pendingDeletions`). Snapshot serialization includes `"deleted": true` and `"pendingDeletions": [...]`.

### 2. Windows PowerShell Command Chaining Syntax Trap
- **Problem**: Windows PowerShell 5.1 does not support `&&` or `||` command chaining operators (it throws a parser syntax error: `The token '&&' is not a valid statement separator in this version`).
- **Fix**: Enforce the rule of running **one command per invocation** or use semicolon `;` separators where applicable.

### 3. MinGW Threading Incompatibilities
- **Problem**: Standard MinGW GCC on Windows often lacks POSIX thread (pthreads) runtime support, making `std::thread` and `std::mutex` throw runtime errors on initialization.
- **Fix**: The backend server is strictly architected around a single-threaded Winsock2 non-blocking event loop using `select()`. Zero `std::thread` calls are used in the core server.
- *(Historical: applied to the C++ server, removed in #46. No longer relevant to the Python server.)*

### 4. Backward Compatibility with Legacy Snapshots
- **Problem**: Snapshots saved before Phase 6 lacked `"deleted"` and `"pendingDeletions"` fields.
- **Fix**: `server_py/snapshot.py` parses `"deleted"` with a fallback to `false` if omitted, and treats omitted `"pendingDeletions"` as an empty list. Legacy documents load without data loss (`tests/unit/test_snapshot.py`, `tests/api/test_persistence.py`).

### 5. Site Id Collisions
- **Problem**: Clients picked random site ids; two live clients with the same id could mint the same `CharId`, and the second insert was dropped as a duplicate.
- **Fix**: The server assigns site ids (`server_py/site_ids.py`), from a counter persisted in `<dataDir>/site-ids.state`, starting at 1000 and never reused. `joined` carries the assigned `siteId`.

### 6. Typo in a Room Id Silently Created a New Room
- **Problem**: Any `join` created the room if it did not exist (#44).
- **Fix**: A plain `join` only enters an existing room; `join` with `"create": true` creates it. Rejected joins get `{"type":"error","code":"invalid_room_id"|"room_not_found"}` (PR #48).

---

## 3. Verified Build, Test, and Run Commands

See `tests/README.md` for details. CI (`.github/workflows/ci.yml`) runs these on pull requests into `staging` and `main`.

```powershell
# 1. Install server + test dependencies (Python 3.11)
python -m pip install -r requirements-dev.txt

# 2. Run the server (defaults: port 8080, data/documents)
python server_py/main.py

# 3. Server unit tests
python -m pytest -m unit

# 4. API tests (real server started in-process)
python -m pytest -m api

# 5. Client unit tests (Vitest)
cd client
npm test

# 6. Client end-to-end tests (Playwright)
npm run test:e2e

# 7. Build Web Client (Vite)
npm run build
```

Git flow: feature branch -> PR into `staging` -> `staging` into `main`.

---

## 4. Known Limitations & Architectural Constraints

1. **One Message per Character**:
   - Every typed or deleted character is its own `op` message (#4). Disk writes are batched (PR #61), but network traffic is not.
2. **Commit `e53d460` Mislabeling**:
   - Commit `e53d460` was committed with message `(feat): Phase 7 of collabpad sucess`.
   - It only added Phase 7 research/plan documentation and method declarations for the C++ server; the debouncing logic was never implemented there. *(Historical: Phase 7 was later delivered in the Python server by PR #61.)*
3. **Tombstones Keep Deleted Text**:
   - Deleted characters remain in memory and in snapshots indefinitely (#32).
4. **Unicode**:
   - Each sequence node holds a single character; characters made of more than one code unit (such as many emojis) are not handled as one unit (#6).
5. **No Authentication on Rooms**:
   - Rooms are isolated by `docId`, but anyone knowing the `docId` can join. Accounts, rooms and roles are tracked in #43.

---

## 5. Security & Sensitive Information Guidelines

- **Zero Secrets Policy**: No passwords, API keys, private tokens, or complete credentials may ever be committed, logged, or recorded in documentation.
- **Network Binding**: `python server_py/main.py` listens on `0.0.0.0` (all interfaces) by default. Exposing it beyond a trusted network requires firewall and reverse proxy considerations, especially since rooms have no authentication (#43).
