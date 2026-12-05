# Project State & Memory

## Current Position
- **Active Milestone**: `Milestone 2` (Production Hardening & Advanced CRDT).
- **Current Phase**: None authorised. Next candidates: `Phase 8` (Batch Operations, issue #4) or security hardening (tracking issue #42).
- **Previous Phase**: `Phase 7` (Asynchronous & Debounced Disk Persistence) — **COMPLETED & VERIFIED** (PR #61, `server_py/hub.py`).
- **Phase 7 Plan (historical, C++ era)**: [PLAN.md](phases/07-asynchronous-debounced-persistence/PLAN.md)
- **Phase 6** (RGA Deletion & Tombstone Tracking) — **COMPLETED & VERIFIED** (now in `server_py/crdt.py` and `client/src/engine/engineBridge.js`).
- **Stack**: Python + JavaScript only. The C++ server, core, WebAssembly bindings and CMake build were removed (server replaced 2026-11-30; remainder deleted in PR #46, 2026-12-03).
- **Codebase Mapping**: Committed in `0d229df` ([codebase/](codebase/)); re-mapped on 2026-12-05 for the Python + JavaScript stack (issue #27).

---

## Architectural Decision Records (ADRs)

### ADR-01: Replicated Growable Array (RGA) CRDT
- **Decision**: Adopt RGA with `(clock, siteId)` ordering rather than Logoot, LSEQ, or Operational Transformation (OT).
- **Rationale**: Eliminates central coordination, guarantees deterministic convergence across network reorderings, and handles concurrent edits after identical parent nodes without lock contention.

### ADR-02: Python asyncio Server (supersedes the zero-dependency C++ server)
- **Decision**: Run the relay on Python 3.11 asyncio with the `websockets` library (`server_py/`). The original hand-written Winsock2 server was replaced on 2026-11-30.
- **Rationale**: One event loop needs no locking, the protocol code is far smaller, and the server runs and is tested on both Linux and Windows in CI.

### ADR-03: Single JavaScript Client Engine (supersedes Dual-Mode Wasm/JS)
- **Decision**: The browser uses only the JavaScript RGA engine in `engineBridge.js`; the WebAssembly mode was removed in PR #46 (see closed issue #30).
- **Rationale**: Wasm mode was never kept in sync with the server snapshot (#1); parity between the Python and JS engines is enforced instead by shared test vectors.

### ADR-04: Atomic Snapshot Persistence
- **Decision**: Write document snapshots to `.tmp` files first, followed by an atomic replace (`os.replace`).
- **Rationale**: Prevents data corruption during server termination or concurrent crash conditions.

### ADR-05: Debounced Saves
- **Decision**: Edits mark a room dirty; one save runs `save_delay` (0.5 s) later via an asyncio timer, plus immediate saves when the last user leaves, on explicit save and on shutdown (PR #61).
- **Rationale**: Per-keystroke full-snapshot rewrites froze the server under bursts (3,000 deletes took ~10 min; now 0.4 s with one write).

---

## Active Gaps & Priority Focus

1. **Per-character messages (Phase 8)**: Every character is still a separate WebSocket message (remaining half of #4).
2. **Security hardening**: No authentication, Origin check, TLS or rate limits (#42; #2, #3, #17, #33–#37; epic #43).
3. **Unicode (Phase 9)**: Engines disagree on UTF-16 code units vs code points (#6).
4. **Tombstones**: Deleted text is kept and sent to every client (#32); no garbage collection (#10).

---

## Quick Reference Commands

- **Install Server Deps**: `pip install -r server_py/requirements.txt` (add `-r requirements-dev.txt` for the test tools)
- **Run Server**: `python server_py/main.py 8080`
- **Run Server Tests**: `python -m pytest -m unit` and `python -m pytest -m api`
- **Run Client Tests**: `cd client ; npm test` (Vitest) and `npm run test:e2e` (Playwright)
- **Run Web Client**: `cd client ; npm run dev`
