# Project Status & Task Tracker (TRACKER.md)

**Status**: Active  
**Milestone**: Milestone 2 (Production Hardening & Advanced CRDT)  
**Current Phase**: None authorised (Phase 7 Completed & Verified)  
**Current State**: AWAITING NEXT PHASE APPROVAL — next candidates: Phase 8 (Batch Operations, issue #4) or security hardening (tracking issue #42)  
**Last Audit**: 2026-12-05

> [!NOTE]
> **Stack change**: CollabPad is now Python + JavaScript only. The C++ WebSocket server was replaced by a Python asyncio server (`server_py/`) on 2026-11-30, and the C++ CRDT core, phase demo executables, WebAssembly bindings and CMake build were deleted in PR #46 (2026-12-03). Phase rows below keep their history; their evidence points at the tests that exist today.

---

## 1. Verified Project State Summary

| Phase | Description | Status | Evidence Level | Verification Evidence |
|---|---|---|---|---|
| **Phase 1** | Sequential CRDT Engine & Lamport Clock | **COMPLETED** | **VERIFIED** | Originally verified with a C++ demo (removed in #46). Now covered by `tests/unit/test_crdt.py` (clock, `CharId` ordering) and `client/src/engine/engineBridge.test.js`. |
| **Phase 2** | RGA Concurrency Engine & Dependency Buffer | **COMPLETED** | **VERIFIED** | Originally verified with a C++ demo (removed in #46). Now covered by `tests/unit/test_crdt.py` (concurrent siblings, delivery-order convergence, out-of-order buffering), shared vectors `tests/vectors/rga_vectors.json` run by both pytest and Vitest, and `tests/api/test_editing.py`. |
| **Phase 3** | WebSocket Server & Room Relay | **COMPLETED** | **VERIFIED** | Originally a hand-written C++ server (replaced 2026-11-30). Now the Python `websockets` server in `server_py/main.py` + `server_py/hub.py`; covered by `tests/api/test_protocol.py` (non-echo relay, room isolation, presence, bad/oversized frames) and `tests/unit/test_hub.py`. |
| **Phase 4** | React Web Application & Live Presence | **COMPLETED** | **VERIFIED** | `client/` builds in CI (`npm run build`); Playwright `client/e2e/collab.spec.js` covers two users typing, deletions, collaborators appearing/disappearing and reload restore. |
| **Phase 5** | Durable Persistence & Crash Recovery | **COMPLETED** | **VERIFIED** | `server_py/repository.py` (atomic `.tmp` + `os.replace`), `server_py/snapshot.py`; covered by `tests/unit/test_repository.py`, `tests/unit/test_snapshot.py` and `tests/api/test_persistence.py` (crash + restart, reconnect catch-up). The WASM bridge part of this phase was removed in #46. |
| **Phase 6** | RGA Deletion & Tombstone Tracking | **COMPLETED** | **VERIFIED** | Originally implemented in C++; now in `server_py/crdt.py` and `client/src/engine/engineBridge.js`. Covered by `tests/unit/test_crdt.py`, shared vectors, `tests/api/test_editing.py` (delete relay, delete-before-insert, duplicate delete), `tests/api/test_persistence.py` (deleted text does not reappear; legacy snapshots load) and E2E. Open follow-ups: #32 (tombstones keep deleted text), #10 (no tombstone GC). |
| **Phase 7** | Asynchronous & Debounced Disk Persistence | **COMPLETED** | **VERIFIED** | PR #61 (merged into `staging`), in `server_py/hub.py`. Edits mark a room dirty and one save runs `save_delay` (0.5 s) later; immediate save when the last user leaves, on explicit save and on shutdown (`flush_all`). Covered by `tests/unit/test_hub.py` (burst saved once, leave saves immediately, `flush_all` on shutdown) and `tests/api/test_persistence.py`. Measured: 3,000 deletes in 0.4 s with one disk write (previously ~10 min with the server unresponsive). |
| **Phase 8** | Batch Operations & Paste Optimization | **NOT STARTED** | **PLANNED** | Remaining half of issue #4 (one message per character). |
| **Phase 9** | Unicode Support | **NOT STARTED** | **PLANNED** | Issue #6 (engines disagree on UTF-16 code units vs code points). |
| **Phase 10**| Concurrency, Limits & Security Hardening | **NOT STARTED** | **PLANNED** | Tracking issue #42 (#2, #3, #17, #33–#37) and epic #43 (rooms, accounts, roles). |

> [!IMPORTANT]
> **Audit Reconciliation Note (historical)**: Git commit `e53d460` (titled `(feat): Phase 7 of collabpad sucess`) only added the Phase 7 plan documents and C++ header declarations; the C++ implementation was never written. Phase 7 was instead implemented in Python by PR #61 after the C++ server was replaced.

---

## 2. Phase 7 Outcome (Completed)

Phase Plan (historical, written for the C++ server): [.planning/phases/07-asynchronous-debounced-persistence/PLAN.md](.planning/phases/07-asynchronous-debounced-persistence/PLAN.md)

Implemented by PR #61 in `server_py/hub.py`:
- [x] Per-operation saves removed: `_apply_op` marks the room dirty via `_persist` instead of rewriting the snapshot on every keystroke.
- [x] Debounced flush: an asyncio `loop.call_later(save_delay, ...)` timer (default 0.5 s) saves all edits that arrived since the first unsaved one in a single write.
- [x] Immediate save when the last session leaves a dirty room (`leave`).
- [x] Shutdown flush: `server_py/main.py` calls `hub.flush_all()` when the server exits.
- [x] Failed save keeps the room dirty, logs a warning and is retried on the next edit, leave, explicit save or shutdown.
- [x] Tests: `tests/unit/test_hub.py`, `tests/api/test_persistence.py`, run in CI.

Differences from the historical plan: no separate idle/max-interval thresholds (one fixed 0.5 s timer started by the first unsaved edit), no `select()` tick or Win32 console handler (asyncio timer and `finally: flush_all()` instead), and no throughput benchmark script in the repo (the 3,000-delete measurement was taken manually for PR #61). Issue #4 stays open for the per-character-message half.

---

## 3. Single Authorized Next Task

**None.** No phase is currently authorised. Candidates awaiting a decision:
- **Phase 8 — Batch Operations & Paste Optimization** (issue #4, per-character messages).
- **Security hardening** (tracking issue #42: #2, #3, #17, #33–#37), followed by the rooms/accounts epic #43.

A phase plan must be written and approved before any implementation starts.

---

## 4. Known Blockers & Open Questions

1. **Tombstone growth & privacy**: deleted characters are kept forever and sent to every client (#32, #10).
2. **Security**: no authentication, Origin check, TLS or rate limits yet (#42 and sub-issues).

---

## 5. Short Project Change Log

- **Commit `c133fc4`**: Implemented Phase 6 deletion support in the (now removed) C++ engine.
- **Commit `92451c9`**: Fixed a deletion bug in Phase 6.
- **Commit `e53d460`**: Added Phase 7 research and plan documents (C++ era).
- **Commit `1d69e7e` / `0cfea9b`**: Ported the WebSocket server from C++ to Python and removed the C++ server (2026-11-30).
- **Commit `4779904`**: Server-assigned, collision-free CRDT site ids (`server_py/site_ids.py`).
- **PRs #31, #45**: Three-layer testing (pytest unit + API, Vitest, Playwright E2E) in GitHub Actions CI.
- **PR #46**: Removed all C++ and WebAssembly; Python and JavaScript only (2026-12-03).
- **PR #47**: New logo.
- **PR #48**: Joining an unknown room returns an error instead of creating it (issue #44).
- **PR #61**: Batched (debounced) document saves — Phase 7.
