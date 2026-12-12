# Project Context: CollabPad

## Overview
CollabPad is a real-time collaborative code and text editing platform. It unites a deterministic Replicated Growable Array (RGA) Conflict-Free Replicated Data Type (CRDT), implemented twice with identical semantics (Python on the server, JavaScript in the browser), a Python asyncio WebSocket relay server, durable document persistence with atomic disk writes, live collaborator presence and cursors, and a React 18 web application.

> The project originally used a C++17 CRDT core, a hand-written Winsock2 WebSocket server and an optional WebAssembly build. The server was replaced by Python on 2026-11-30 and all C++/WebAssembly code was removed in PR #46 (2026-12-03).

---

## Core Problem Statement & Vision
Real-time collaborative editing often relies on heavyweight cloud brokers, external operational transformation (OT) engines, or complex third-party SaaS dependencies. 

CollabPad proves that low-latency, deterministic multi-user text collaboration can be achieved with:
1. **Minimal Server Dependencies**: A small Python 3.11 server whose only runtime dependency is the `websockets` library.
2. **Deterministic Concurrency**: A pure RGA CRDT that resolves conflicts deterministically via `(Lamport clock, siteId)` ordering, completely eliminating merge collisions and lock contention. Site ids are assigned by the server so they never collide.
3. **Fault-Tolerant Session Resilience**: Causal dependency buffering for out-of-order operation arrival, client-side bounded exponential backoff reconnection, offline edit buffering, and durable atomic JSON snapshot persistence surviving server restarts.
4. **Engine Parity**: The Python and JavaScript engines are checked against the same shared test vectors (`tests/vectors/rga_vectors.json`).

---

## Architecture & Technology Stack

| Component | Technology | Primary Responsibilities |
|---|---|---|
| **Server CRDT** | Python 3.11 (`server_py/crdt.py`) | RGA sequence, `CharId` generation, Lamport clock ordering, tombstone deletions, pending insert/delete buffers, snapshots. |
| **Relay Server** | Python asyncio + `websockets` (`server_py/main.py`, `hub.py`) | WebSocket handling, room routing (`DocumentHub`), presence, session lifecycle, debounced saves. |
| **Persistence** | Python (`server_py/repository.py`, `snapshot.py`) | `FileRepository` writing JSON snapshots to `data/documents` via atomic `.tmp` + `os.replace`. |
| **Site Ids** | Python (`server_py/site_ids.py`) | Server-assigned, collision-free CRDT site ids that are never reissued. |
| **Web Client** | React 18 + Vite 5 (JSX) | Dark engineering UI, code editor with dynamic line numbering, collaborator cursors, presence indicators, activity log. |
| **Client CRDT** | JavaScript (`client/src/engine/engineBridge.js`) | Browser RGA engine with the same ordering rules as the server. |
| **Test Suite** | pytest, Vitest, Playwright | Unit (`tests/unit`), API against a real server (`tests/api`), client engine (`engineBridge.test.js`) and E2E (`client/e2e`), all run in GitHub Actions CI. |

---

## Architectural Principles & Constraints

1. **Decoupled Algorithmic Core**: The CRDT modules (`server_py/crdt.py`, `client/src/engine/engineBridge.js`) stay free of networking and file I/O.
2. **Engine Parity**: Any change to CRDT semantics must be made in both engines and pass the shared vectors.
3. **Deterministic Ordering**: All concurrent insertions after identical parents are ordered by higher Lamport clock first, tie-broken by higher site ID.
4. **Crash-Safe Persistence**: Disk updates must never write directly to live document files. All modifications write to temporary files first and atomically replace the destination (`os.replace`).
5. **Non-Blocking Client UI**: React state updates must never lock or stall the browser rendering thread. Complex operations are buffered or handled in refs.
