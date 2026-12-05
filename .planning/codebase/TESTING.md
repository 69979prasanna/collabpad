# Testing Strategy & Test Suites

> Last mapped: 2026-12-05. See also `tests/README.md`.

## Testing Overview

Three layers, all run by CI (`.github/workflows/ci.yml`) on pull requests and pushes to `staging` and `main`. No test touches the real `data/documents` directory.

```
+-------------------------------------------------------------------------+
|                          Test Suite Hierarchy                           |
+-------------------------------------------------------------------------+
  |
  +---> 1. Unit
  |     - tests/unit/*.py               (pytest, fakes from tests/fakes.py)
  |     - client/src/**/*.test.js       (Vitest)
  |     - tests/vectors/rga_vectors.json (shared by both engines)
  |
  +---> 2. API (WebSocket protocol)
  |     - tests/api/*.py                (pytest, real server in-process)
  |
  +---> 3. End-to-end
        - client/e2e/collab.spec.js     (Playwright, real browser + real server)
```

---

## Setup

```
python -m pip install -r requirements-dev.txt
cd client && npm ci && npx playwright install chromium
```

---

## 1. Unit Tests

### Server (`tests/unit`, run with `python -m pytest -m unit`)
`tests/conftest.py` puts `server_py/` on `sys.path` and tags tests `unit`/`api` by folder.
- `test_crdt.py`: `CharId` ordering, `LamportClock`, `Sequence` (insert, duplicate, tombstones, direct child), `Replica` (sibling ordering, delivery-order independence, buffered out-of-order inserts and deletes, snapshot round trip), and every shared vector.
- `test_hub.py`: room creation/restore, non-echo broadcast, room isolation, op/delete persistence, invalid ops, leave presence, presence status, failed saves, and save batching (burst saved once, save on last leave, `flush_all` on shutdown). Uses `FakeRepository`, `FakeConnection` and `recording_broadcast`.
- `test_repository.py`: save/load, no leftover temp file, overwrite, doc id sanitising, missing/empty/corrupt files, empty doc id, `list_documents`.
- `test_site_ids.py`: fresh ids from 1000, legacy random ids replaced, unissued ids not trusted, live ids not shared, counter survives restart, corrupt state file.
- `test_snapshot.py`: wire shape, special characters, compact ASCII output, raw control characters in old files, legacy pending-deletion form, invalid input.

### Client (`client/src/engine/engineBridge.test.js`, run with `cd client && npm test`)
- `CharId` ordering, local typing and deleting, snapshots, and the shared RGA vectors. Vitest only picks up `src/**/*.test.{js,jsx}` (`test.include` in `client/vite.config.js`).

### Shared vectors (`tests/vectors/`)
- `rga_vectors.json` holds op streams with the expected text and node order; both the Python and JavaScript engines must reproduce them, so the engines cannot drift apart.
- Regenerate only when the ordering rules change on purpose: `python tests/vectors/generate.py`.

---

## 2. API Tests (`tests/api`, run with `python -m pytest -m api`)

- The `server` fixture (`tests/api/conftest.py`) starts the real server in-process via `LiveServer` (`tests/wsclient.py`) on a free port with a temporary data directory. `LiveServer.restart()` simulates a crash (no final flush).
- `test_protocol.py`: `joined` shape, relay without echo, room isolation, presence join/leave, `sync`/`saved` replies, messages before join, wrong-room ops, bad and binary messages, invalid room ids, oversized frames, unknown-room `room_not_found` error, plain join of an existing room, rejected join keeps the current room.
- `test_editing.py`: two clients see each other's edits, concurrent inserts converge, duplicate ops, out-of-order ops, deletes relayed and applied, delete before insert, duplicate deletes.
- `test_persistence.py`: edits written to disk, survival across crash and restart, deleted text stays deleted after restart, reconnecting client gets missed edits, legacy snapshots load, `create` makes an empty document, plain join of an unknown room writes no file.
- `test_site_id_assignment.py`: distinct ids per client, duplicated tab gets a fresh id, reconnect keeps its id, ids never reissued after restart, formerly colliding clients keep both edits.

---

## 3. End-to-End Tests (`client/e2e`, run with `cd client && npm run test:e2e`)

- `client/playwright.config.js` starts two web servers: `node e2e/start-server.mjs` (the Python server on port 8181 with a freshly emptied `data/e2e-documents`) and Vite on port 3100 with `VITE_WS_URL=ws://127.0.0.1:8181`. Chromium only; tests run serially, each in its own room.
- `collab.spec.js`: app loads and connects, two users see each other type (including mid-text edits), deletions sync, each tab gets its own site id, collaborators appear and disappear, document restored after reload, unknown room shows an error and stays in the current room, invalid room id rejected, shared link to an unknown room falls back, new document created and joined by another user.

---

## CI Jobs (`.github/workflows/ci.yml`)

| Job | Runs on | Steps |
|---|---|---|
| `server` | Ubuntu + Windows, Python 3.11 | `pip install -r requirements-dev.txt`, `python -m pytest -m unit`, `python -m pytest -m api` |
| `client` | Ubuntu, Node 22 | `npm ci`, `npm test`, `npm run build` |
| `e2e` | Ubuntu, Python 3.11 + Node 22 (after `server` and `client`) | install server deps, `npm ci`, `npx playwright install --with-deps chromium`, `npm run test:e2e`; uploads the Playwright report on failure |

---

## Commands Summary

| Command | Where | What |
|---|---|---|
| `python -m pytest` | repo root | All Python tests (unit + API) |
| `python -m pytest -m unit` / `-m api` | repo root | One layer |
| `npm test` | `client/` | Vitest unit tests |
| `npm run test:e2e` | `client/` | Playwright E2E |
| `npm run build` | `client/` | Production build check |
