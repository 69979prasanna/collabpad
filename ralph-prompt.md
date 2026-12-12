# CollabPad Ralph Loop Prompt

## Mandatory Reading Order
Before performing any work, read the project control documents in this exact sequence:
1. `RULES.md` — Non-negotiable coding rules and task boundary constraints.
2. `PRD.md` and relevant sections of `DESIGN.md` — Product and architectural contracts.
3. `MEMORY.md` — Architectural decisions (ADRs) and repository gotchas.
4. `TRACKER.md` and `.planning/STATE.md` — Active status and authorized task boundary.
5. The active approved phase plan named in `TRACKER.md`, if any.

The stack is Python (server, `server_py/`) and JavaScript (React client, `client/`) only. There is no C++, WebAssembly, or CMake build.

---

## Current Objective: None Authorised
Phase 7 (asynchronous & debounced persistence) is complete: batched saves were implemented in `server_py/hub.py` by PR #61. No next phase is authorised yet; `TRACKER.md` lists the candidates (Phase 8 batch operations, issue #4; security hardening, issue #42).

If `TRACKER.md` does not name a single authorised task, stop and ask for approval. Do not pick a task yourself.

---

## Required Execution Process
1. Inspect `git status` and working tree before making any changes.
2. Confirm the task is authorised in `TRACKER.md` and read its plan.
3. Make the minimal edits required by that task only.
4. Run regression checks:
   - `python -m pytest -m unit`
   - `python -m pytest -m api`
   - In `client/`, when the client is touched: `npm test`, `npm run build`, `npm run test:e2e`.
5. Review the full `git diff`.
6. Generate a concise completion report specifying changed files, commands executed, actual test outcomes, and next step.

---

## Strict Restrictions
- **One bounded task only**: Implement only the authorised task. Do not proceed to later tasks or phases.
- **Do not invent follow-up tasks** or expand scope beyond the files the task names.
- **Do not change CRDT ordering or pending-buffer behavior** in `server_py/crdt.py` or `client/src/engine/engineBridge.js` unless the task says so; if you do, change both and regenerate `tests/vectors/rga_vectors.json`.
- **Do not alter wire protocol or JSON serialization formats**.
- **Never discard user changes or uncommitted work**.
- **Never commit, push, or reset automatically**.
- Stop and explain if any build fails, tests regress, or out-of-scope edits are needed.
