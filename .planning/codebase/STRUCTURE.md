# Repository Structure

> Last mapped: 2026-12-05. The project is Python + JavaScript only.

## Directory Layout

```
collabpad/
├── README.md                      # Project overview and quick start
├── AGENTS.md, RULES.md, PRD.md,   # Agent instructions, rules, product requirements,
│   DESIGN.md, MEMORY.md,          #   design, decisions and status tracking
│   TRACKER.md, PROJECT_RULES.md,
│   GSD-STYLE.md
├── VERSION                        # Project version string
├── pytest.ini                     # pytest config: testpaths=tests, asyncio_mode=auto, unit/api markers
├── requirements-dev.txt           # Dev deps: -r server_py/requirements.txt + pytest, pytest-asyncio
├── .gitignore                     # Ignores node_modules, dist, data/, __pycache__, test output, .env
├── .github/
│   └── workflows/
│       └── ci.yml                 # CI: server (pytest unit + api), client (Vitest + build), e2e (Playwright)
├── server_py/                     # Python WebSocket server (asyncio + websockets)
│   ├── main.py                    # Entry point, CLI args, message dispatch (CollabServer), join/create rules
│   ├── hub.py                     # DocumentHub: rooms, presence, relay, batched (debounced) saves
│   ├── crdt.py                    # RGA engine: CharId, LamportClock, InsertionOp, DeletionOp, Sequence, Replica
│   ├── repository.py              # FileRepository: <docId>.json files, atomic .tmp + os.replace
│   ├── snapshot.py                # DocumentSnapshot <-> JSON (disk and wire format)
│   ├── site_ids.py                # SiteIdAllocator: server-assigned, never-reused site ids
│   └── requirements.txt           # websockets>=13.0
├── client/                        # React 18 + Vite 5 web app
│   ├── index.html                 # HTML shell
│   ├── package.json               # Scripts: dev, build, preview, test (vitest run), test:e2e (playwright test)
│   ├── package-lock.json
│   ├── vite.config.js             # Dev server port 3000, trycloudflare allowed hosts, Vitest include
│   ├── playwright.config.js       # E2E config: starts Python server (8181) + Vite (3100)
│   ├── public/                    # Logo PNGs (64/192/512), favicon.ico, favicon-32.png, apple-touch-icon.png
│   ├── e2e/
│   │   ├── collab.spec.js         # Playwright end-to-end tests
│   │   └── start-server.mjs       # Starts server_py/main.py on a throwaway data/e2e-documents dir
│   └── src/
│       ├── main.jsx               # React DOM entry point
│       ├── App.jsx                # Root state: site id, active room, documents, text diffing -> ops
│       ├── index.css              # Design tokens (CSS custom properties) and all styles
│       ├── components/
│       │   ├── Background3D.jsx       # Decorative CSS-animated backdrop
│       │   ├── CollaboratorsPanel.jsx # Collaborator cards and activity feed
│       │   ├── Editor.jsx             # Text surface, line gutter, remote cursor flags
│       │   ├── EngineStatusBanner.jsx # Engine label, character count, queued-op count
│       │   ├── ShareModal.jsx         # Share room link dialog
│       │   ├── Sidebar.jsx            # Document list, create/join room
│       │   └── Toolbar.jsx            # Title, connection status, collaborators, invite
│       ├── engine/
│       │   ├── engineBridge.js        # JavaScript RGA engine (CharId, Character, Sequence, EngineBridge)
│       │   └── engineBridge.test.js   # Vitest unit tests + shared RGA vectors
│       └── hooks/
│           ├── useCollabSocket.js     # WebSocket hook: join, backoff, offline queue, presence, cursors
│           └── tilt.js                # Pointer-driven 3D tilt handlers for cards
├── tests/                         # Python tests (see tests/README.md)
│   ├── README.md                  # Test layers and how to run them
│   ├── conftest.py                # Adds server_py/ to sys.path; tags tests unit/api by folder
│   ├── fakes.py                   # FakeRepository, FakeConnection, recording_broadcast
│   ├── wsclient.py                # Client + LiveServer helpers for API tests
│   ├── unit/                      # test_crdt, test_hub, test_repository, test_site_ids, test_snapshot
│   ├── api/                       # conftest (server fixture), test_protocol, test_editing,
│   │                              #   test_persistence, test_site_id_assignment
│   └── vectors/
│       ├── generate.py            # Regenerates rga_vectors.json from the Python engine
│       └── rga_vectors.json       # Shared CRDT vectors used by pytest and Vitest
├── docs/tasks/                    # Task notes (phase 6)
├── scripts/                       # GSD tooling: repo search and agent/skill/template validation (.sh + .ps1)
├── .planning/                     # GSD planning: PROJECT, REQUIREMENTS, ROADMAP, STATE, codebase/ map, phases/
├── .agent/, .agents/, .gsd/,      # AI-agent workflows, skills, templates and adapters
│   .gemini/, adapters/
└── data/                          # Runtime storage (gitignored, created on demand)
    ├── documents/                 # Default document store: <docId>.json + site-ids.state
    └── e2e-documents/             # Throwaway store used by Playwright runs
```

`client/node_modules/`, `client/dist/`, `client/test-results/` and `client/playwright-report/` are generated and gitignored.

---

## Module Boundaries & Responsibilities

### 1. `server_py/` (Network, rooms, CRDT, persistence)
- `main.py` owns the WebSocket connection lifecycle and message dispatch; it validates room ids (`^[A-Za-z0-9_-]{1,64}$`) and only creates a room on `join` with `"create": true`.
- `hub.py` isolates rooms, relays messages to other sessions in the same room (no echo), applies ops to the room's server replica (site 0) and schedules saves.
- `crdt.py` is pure algorithm with no I/O; `snapshot.py` and `repository.py` handle the JSON format and disk.
- `site_ids.py` hands out unique site ids and persists its counter in `<dataDir>/site-ids.state`.
- `server_py/` is a flat folder of modules (packaging tracked in #23); tests import it by adding it to `sys.path`.

### 2. `client/` (User interface and browser engine)
- Talks to the server only over WebSocket (JSON text frames).
- `engineBridge.js` keeps the CRDT logic out of React components; `App.jsx` turns textarea changes into insert/delete ops.

### 3. `tests/` and `client/` tests (Verification)
- `tests/unit`: one module at a time, with fakes for disk and sockets.
- `tests/api`: real server started in-process on a free port with a temp data dir.
- `tests/vectors`: op streams that both engines must reproduce.
- `client/src/**/*.test.js` (Vitest) and `client/e2e` (Playwright).

---

## Key Entry Points

| Component | Entry File | Command |
|---|---|---|
| **WebSocket server** | `server_py/main.py` | `python server_py/main.py [port] [dataDir]` (defaults `8080`, `data/documents`) |
| **Web client dev server** | `client/src/main.jsx` | `cd client && npm run dev` (port 3000) |
| **Web client production build** | `client/vite.config.js` | `cd client && npm run build` |
| **Python tests (unit + API)** | `pytest.ini`, `tests/` | `python -m pytest` (or `-m unit` / `-m api`) |
| **Client unit tests** | `client/src/**/*.test.js` | `cd client && npm test` |
| **End-to-end tests** | `client/e2e/collab.spec.js` | `cd client && npm run test:e2e` |
| **Regenerate shared vectors** | `tests/vectors/generate.py` | `python tests/vectors/generate.py` |
