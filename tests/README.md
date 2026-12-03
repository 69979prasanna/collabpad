# CollabPad tests

Three layers, all run by CI on every pull request into `staging` and `main`.

| Layer | What it checks | Where | Run locally |
|---|---|---|---|
| **Unit** | One function or class, fast, no network | `tests/unit` (server), `client/src/**/*.test.js` (client) | `python -m pytest -m unit` · `cd client && npm test` |
| **API** | The WebSocket protocol: message in, reply out, rights, errors, shapes | `tests/api` | `python -m pytest -m api` |
| **End-to-end** | Real browser, real app, real server | `client/e2e` | `cd client && npm run test:e2e` |

Everything at once: `python -m pytest` plus `npm test` and `npm run test:e2e` in `client/`.

## Fakes for outside systems
- `tests/fakes.py`:
  - `FakeRepository`: an in-memory "disk".
  - `FakeConnection` + `recording_broadcast`: fake sockets, so the room hub can be unit-tested without a network.
- API tests start the real server in-process on a free port with a temporary data dir (`tests/wsclient.py`).
- E2E tests start it on port 8181 with `data/e2e-documents`.
- No test ever touches `data/documents`.

## Shared engine vectors
`tests/vectors/rga_vectors.json` holds CRDT op streams with expected results. The Python engine (`tests/unit/test_crdt.py`) and the browser engine (`client/src/engine/engineBridge.test.js`) must both reproduce them, so the two engines can't drift apart.

Regenerate the file only when the ordering rules change on purpose: `python tests/vectors/generate.py`.

## Setup
```
python -m pip install -r requirements-dev.txt
cd client && npm ci && npx playwright install chromium
```

## Known gaps (marked `xfail`)
`tests/api/test_protocol.py` has two `xfail` tests for #44: joining an unknown or invalid room should return an error. They start passing, and then must have the marker removed, once #44 is fixed.
