# Technology Stack

> Last mapped: 2026-12-05.

## Overview
CollabPad is a real-time collaborative text editor. A Python asyncio WebSocket server (`server_py/`) holds each room's authoritative RGA CRDT replica and persists documents as JSON files; a React 18 single-page app (`client/`) runs a matching JavaScript RGA engine in the browser.

---

## Core Languages & Runtimes

| Layer | Language | Runtime | Notes |
|---|---|---|---|
| **WebSocket server + server CRDT** | Python 3.11 (CI version) | CPython, `asyncio` | `server_py/`, single event loop, no locking |
| **Web client + browser CRDT** | JavaScript (ES modules, JSX) | Node.js 22 in CI for tooling; modern browsers at runtime | React 18 SPA built with Vite 5 |
| **Tests** | Python (pytest) and JavaScript (Vitest, Playwright) | CPython 3.11, Node.js 22 | See `TESTING.md` |

---

## Build & Tooling

### Server
- No build step. Run with `python server_py/main.py [port] [dataDir]`.
- Dependencies installed with pip: `python -m pip install -r requirements-dev.txt` (dev) or `-r server_py/requirements.txt` (runtime only).
- `pytest.ini` at the repo root: `testpaths = tests`, `asyncio_mode = auto`, markers `unit` and `api`.
- No packaging (`pyproject.toml`) yet: tracked in #23.

### Web Client
- **Package manager**: npm (`client/package.json`, `client/package-lock.json`).
- **Module format**: native ES modules (`"type": "module"`).
- **Scripts**: `dev` (vite), `build` (vite build), `preview` (vite preview), `test` (vitest run), `test:e2e` (playwright test).
- **Dev server**: port `3000`, Cloudflare Tunnel hosts allowed (`*.trycloudflare.com`) in `client/vite.config.js`.
- **Server URL**: `import.meta.env.VITE_WS_URL`, falling back to `ws://127.0.0.1:8080` (#8).

### CI
- GitHub Actions, `.github/workflows/ci.yml`, on pull requests and pushes to `staging` and `main`: Python unit + API tests on Ubuntu and Windows, client Vitest + build, then Playwright E2E.

---

## Dependencies & Libraries

### Server runtime (`server_py/requirements.txt`)
- **`websockets` (`>=13.0`)**: WebSocket server (`websockets.asyncio.server.serve`) and `websockets.broadcast` for room fan-out. Frame size capped at 1 MiB (`MAX_FRAME_BYTES`).
- Standard library: `asyncio`, `json`, `os`, `re`, `dataclasses`, `itertools`.

### Server dev (`requirements-dev.txt`)
- **`pytest` (`>=8,<10`)** and **`pytest-asyncio` (`>=0.24,<2`)**.

### Web client dependencies (`client/package.json`)
- **`react` (`^18.3.1`)**, **`react-dom` (`^18.3.1`)**: UI.
- **`lucide-react` (`^0.344.0`)**: icons.

### Web client dev dependencies
- **`vite` (`^5.4.2`)** with **`@vitejs/plugin-react` (`^4.3.1`)**: dev server and bundler.
- **`vitest` (`^2.1.9`)**: client unit tests.
- **`@playwright/test` (`^1.65.2`)**: end-to-end browser tests (Chromium).

---

## Target Platforms & Environment Requirements

| Target | Platform | Prerequisites |
|---|---|---|
| **Server** | Any OS with Python (CI tests Ubuntu and Windows) | Python 3.11 + `pip install -r server_py/requirements.txt` |
| **Web client** | Modern browsers (Chrome, Edge, Firefox, Safari) | Node.js + npm for development and builds |
| **Tests** | Same as above | `requirements-dev.txt`; `npm ci`; `npx playwright install chromium` for E2E |
