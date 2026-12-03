"""
server_py/main.py
-----------------
CollabPad real-time server in Python (replaced the former C++ server).

Usage:
    python server_py/main.py [port] [dataDir]

Defaults: port 8080, dataDir data/documents. Same JSON wire protocol as the
former C++ server (join / joined / op / cursor / presence / sync_req / load / sync /
save / saved). `joined` also carries the server-assigned `siteId`.
"""
from __future__ import annotations

import asyncio
import itertools
import json
import re
import sys

from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from hub import DocumentHub, Session
from repository import FileRepository
from site_ids import SiteIdAllocator
from snapshot import dumps, snapshot_to_dict

MAX_FRAME_BYTES = 1024 * 1024  # same 1 MiB limit as the C++ server
_DOC_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_session_ids = itertools.count(1)


def log(msg: str) -> None:
    print(msg, flush=True)


class CollabServer:
    def __init__(self, hub: DocumentHub, site_ids: SiteIdAllocator):
        self.hub = hub
        self.site_ids = site_ids

    async def handler(self, ws) -> None:
        session = Session(id=next(_session_ids), ws=ws)
        log(f"[Server] WebSocket handshake complete. Session {session.id} connected.")
        try:
            async for raw in ws:
                if isinstance(raw, bytes):
                    continue  # binary frames are ignored, as before
                await self.handle_message(session, raw)
        except ConnectionClosed:
            pass
        finally:
            if session.doc_id:
                self.hub.leave(session.doc_id, session.id)
                session.doc_id = ""
            self.site_ids.release_session(session.id)
            log(f"[Session {session.id}] Closed.")

    async def handle_message(self, session: Session, raw: str) -> None:
        try:
            msg = json.loads(raw)
        except ValueError:
            log(f"[Session {session.id}] Invalid JSON, ignoring.")
            return
        if not isinstance(msg, dict) or not isinstance(msg.get("type"), str) or not msg["type"]:
            log(f'[Session {session.id}] Missing "type" field, ignoring.')
            return

        mtype = msg["type"]
        if mtype == "join":
            await self.handle_join(session, msg)
        elif mtype in ("op", "cursor", "presence"):
            if not session.doc_id:
                log(f"[Session {session.id}] message received before join, ignoring.")
            elif msg.get("docId") != session.doc_id:
                log(f"[Session {session.id}] op docId mismatch, ignoring.")
            else:
                self.hub.broadcast(session.doc_id, session.id, raw, msg)
        elif mtype in ("sync_req", "load"):
            if session.doc_id:
                snap = self.hub.get_snapshot(session.doc_id)
                await session.ws.send(dumps({
                    "type": "sync",
                    "docId": session.doc_id,
                    "snapshot": snapshot_to_dict(snap),
                }))
        elif mtype == "save":
            if session.doc_id:
                ok = self.hub.save_document(session.doc_id)
                await session.ws.send(dumps({
                    "type": "saved",
                    "docId": session.doc_id,
                    "status": "ok" if ok else "error",
                }))
        else:
            log(f'[Session {session.id}] Unknown message type "{mtype}", ignoring.')

    async def handle_join(self, session: Session, msg: dict) -> None:
        doc_id = msg.get("docId")
        if not isinstance(doc_id, str) or not doc_id:
            log(f"[Session {session.id}] join: missing or empty docId.")
            return
        if not _DOC_ID.match(doc_id):
            log(f"[Session {session.id}] join: invalid docId.")
            return

        try:
            requested = max(0, int(msg.get("siteId") or 0))
        except (TypeError, ValueError):
            requested = 0
        # The server is the authority on site ids, so live clients never collide.
        site_id = self.site_ids.acquire(session.id, requested)
        if site_id != requested:
            log(f"[Session {session.id}] Assigned site id {site_id} (requested {requested}).")
        name = msg.get("name")
        session.site_id = site_id
        session.name = name if isinstance(name, str) and name else f"User {site_id}"

        if session.doc_id and session.doc_id != doc_id:
            self.hub.leave(session.doc_id, session.id)
        session.doc_id = doc_id

        snap = self.hub.join(doc_id, session)
        await session.ws.send(dumps({
            "type": "joined",
            "docId": doc_id,
            "sessionId": session.id,
            "siteId": site_id,
            "title": snap.title,
            "clock": snap.clock,
            "snapshot": snapshot_to_dict(snap),
        }))
        log(f'[Session {session.id}] Joined doc "{doc_id}" (Site #{site_id}, name: "{session.name}")')


def create_app(data_dir: str, repository=None) -> CollabServer:
    """Wire up the server. Tests pass a fake repository or a temp data_dir."""
    hub = DocumentHub(repository if repository is not None else FileRepository(data_dir))
    return CollabServer(hub, SiteIdAllocator(data_dir))


async def start(app: CollabServer, host: str = "127.0.0.1", port: int = 0):
    """Start listening and return the websockets Server (port 0 = any free port)."""
    return await serve(app.handler, host, port, max_size=MAX_FRAME_BYTES)


async def run(port: int, data_dir: str, host: str = "0.0.0.0") -> None:
    app = create_app(data_dir)
    try:
        async with await start(app, host, port) as ws_server:
            log(f"[Server] Listening on port {port} ...")
            log("[Server] Press Ctrl+C to stop.")
            await ws_server.serve_forever()
    finally:
        app.hub.flush_all()
        log("[Main] Server exited cleanly.")


def main(argv) -> int:
    port = 8080
    data_dir = "data/documents"
    if len(argv) >= 2:
        try:
            p = int(argv[1])
            if not 0 < p <= 65535:
                raise ValueError
            port = p
        except ValueError:
            log(f"[Main] Invalid port: {argv[1]}. Using default 8080.")
    if len(argv) >= 3:
        data_dir = argv[2]

    log("========================================")
    log("  CollabPad Real-Time Server  (Python)")
    log("========================================")
    try:
        asyncio.run(run(port, data_dir))
    except KeyboardInterrupt:
        log("\n[Main] Interrupted. Server stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
