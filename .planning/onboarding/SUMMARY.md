# Onboarding Summary: CollabPad

## Overview
CollabPad was successfully onboarded into the GSD planning system. The brownfield codebase analysis mapped 100% of the architecture, protocols, dependencies, and testing infrastructure, creating a structured foundation for future phases.

> **Update (2026-12-05):** Onboarding happened while CollabPad had a C++ core and server. The server was replaced by Python on 2026-11-30 and all C++/WebAssembly code was removed in PR #46 (2026-12-03). The highlights below describe the current Python + JavaScript stack; the [codebase map](../codebase/) still reflects the original C++ codebase.

---

## Onboarding Artifacts Created

| Artifact | Purpose | Location |
|---|---|---|
| **Codebase Map** | 7 structured documents covering stack, architecture, conventions, and debt (re-mapped 2026-12-05 for the Python + JavaScript stack) | [../codebase/](../codebase/) |
| **Project Context** | High-level problem statement, architectural principles, and component inventory | [PROJECT.md](../PROJECT.md) |
| **Requirements Matrix** | Implemented (v1.0) and planned (v1.1) functional & non-functional requirements | [REQUIREMENTS.md](../REQUIREMENTS.md) |
| **Roadmap** | Milestone 1 (Phases 1–5 completed) and Milestone 2 (Phases 6–7 completed, 8–10 planned) | [ROADMAP.md](../ROADMAP.md) |
| **Project Memory & State**| Architectural decision records (ADRs), current position, and next action | [STATE.md](../STATE.md) |
| **Configuration** | GSD workflow preferences | [config.json](../config.json) |

---

## Key Architectural Highlights

1. **CRDT Core**: Deterministic Replicated Growable Array (RGA) ordered by `(clock, siteId)` with out-of-order dependency buffering and tombstone deletions, implemented in `server_py/crdt.py` and `client/src/engine/engineBridge.js` and kept in step by shared test vectors.
2. **WebSocket Relay**: Python 3.11 asyncio server using the `websockets` library in `server_py/`, with room isolation, presence and server-assigned site ids.
3. **Resilient Persistence**: Atomic `.tmp` to `.json` replacement via `os.replace`, with debounced saves, ensures zero document corruption across server restarts.
4. **Tested in CI**: pytest unit and API tests, Vitest and Playwright E2E run in GitHub Actions for pull requests into `staging` and `main`.

---

## Next Steps

Phases 6 and 7 are complete. No phase is currently authorised; see [STATE.md](../STATE.md) for the next candidates (Phase 8, batch operations, or security hardening under issue #42).
