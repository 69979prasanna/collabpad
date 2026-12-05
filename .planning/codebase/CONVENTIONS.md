# Coding Conventions & Design Patterns

> Last mapped: 2026-12-05.

## Code Organization & Architecture Patterns

CollabPad has two languages: Python for the server (`server_py/`) and tests (`tests/`), and JavaScript/React for the client (`client/`). The RGA engine exists in both and must stay behaviourally identical (checked by `tests/vectors/rga_vectors.json`).

---

## 1. Python Conventions (`server_py/`)

### File Organization
- Flat folder of modules (`main.py`, `hub.py`, `crdt.py`, `repository.py`, `snapshot.py`, `site_ids.py`) importing each other by bare module name; no package yet (#23).
- Each module starts with a docstring naming the file and its purpose.
- `from __future__ import annotations` and type hints on public functions.

### Naming
- Classes `PascalCase` (`CharId`, `Sequence`, `Replica`, `DocumentHub`, `FileRepository`, `SiteIdAllocator`).
- Functions, methods and attributes `snake_case` (`apply_operation`, `find_insert_index`, `save_document`); internal helpers have a leading underscore (`_persist`, `_flush_room`, `_try_apply_pending`).
- Constants `UPPER_SNAKE_CASE` (`MAX_FRAME_BYTES`, `DEFAULT_SAVE_DELAY`, `FIRST_SITE_ID`).
- Wire/JSON fields stay `camelCase` (`docId`, `siteId`, `afterId`, `targetId`, `pendingDeletions`).

### Data & Concurrency
- `@dataclass` / `NamedTuple` for value types (`CharId`, `InsertionOp`, `DeletionOp`, `Session`, `DocumentRoom`).
- Everything runs on one asyncio event loop; no locks. Saves are debounced with `loop.call_later`; without a running loop (unit tests) they happen immediately.
- Dependencies that touch the outside world are injectable: `DocumentHub(repository, send_many, save_delay)` and `create_app(data_dir, repository)`.

### Error Handling
- Bad input is logged and ignored rather than raised: invalid JSON, unknown types, malformed ops, messages before join.
- Rejected joins get a structured `error` reply (`invalid_room_id`, `room_not_found`).
- File writes go to a `.tmp` file then `os.replace`; failures return `False` and are logged.
- JSON output uses `snapshot.dumps` (compact, `ensure_ascii=True`) so lone UTF-16 surrogates from JS clients still serialise.

### Logging
- `print(..., flush=True)` with a bracketed component prefix (`[Server]`, `[Session N]`, `[Hub]`, `[FileRepository]`, `[SiteIds]`) (#24).

---

## 2. JavaScript & React Conventions (`client/`)

### Component Architecture
- Function components with hooks (`useState`, `useEffect`, `useRef`, `useCallback`); named exports for components (`export function Editor`), default export for `App`.
- Files: `PascalCase.jsx` for components, `useX.js` for hooks, plain `camelCase.js` for helpers (`tilt.js`, `engineBridge.js`).
- CRDT logic lives in ES classes in `client/src/engine/engineBridge.js` (`CharId`, `Character`, `Sequence`, `EngineBridge`), not in components.

### State & Performance Patterns
- Mutable, high-frequency objects are held in refs: the engine (`engineRef`), socket (`wsRef`), offline queue (`offlineQueueRef`), and callback/identity refs so reconnect logic does not re-run on every render.
- Cursor messages throttled to 45 ms (`lastCursorSendRef`); reconnect uses jittered exponential backoff capped at 15 s (`backoffDelayRef`).
- Room id validation mirrors the server regex (`ROOM_ID` in `App.jsx`).

### CSS & Styling
- Plain CSS in `client/src/index.css` with design tokens as custom properties, e.g. `--bg-app`, `--bg-surface`, `--border-subtle`, `--border-focus`, `--text-primary`, `--accent-primary`, `--color-success` / `--color-warning` / `--color-error` / `--color-info`, `--font-sans` (Inter), `--font-mono` (JetBrains Mono).
- Light and dark themes (`collabpad_theme` in `localStorage`); semantic class names (`.engine-banner`, `.tilt`, `.bg-scene`).

---

## 3. Test Conventions

### Python (`tests/`)
- pytest with `asyncio_mode = auto`; plain `assert`s; descriptive `test_<behaviour>` names.
- Layer is set by folder (`tests/unit` -> `unit` marker, `tests/api` -> `api` marker) in `tests/conftest.py`.
- Unit tests use fakes from `tests/fakes.py` instead of disk and sockets; API tests use the `server` fixture and `Client` helpers from `tests/wsclient.py`, always with a temp data dir.

### JavaScript (`client/`)
- Vitest `describe`/`it` with `expect`, colocated as `*.test.js` next to the code.
- Playwright tests in `client/e2e/`, each using its own room against a throwaway data dir.
