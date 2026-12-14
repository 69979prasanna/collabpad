"""
server_py/main.py
-----------------
CollabPad real-time WebSocket server.

Usage:
    python server_py/main.py [port] [dataDir]

Defaults: port 8080, dataDir data/documents. JSON wire protocol:
join / joined / op / cursor / presence / sync_req / load / sync / save / saved /
file_type / rooms_status / error.
`joined` also carries the server-assigned `siteId`. `join` only enters a room
that exists; `join` with `"create": true` creates it if needed. A create may
carry `"text"` (an uploaded file, at most MAX_UPLOAD_CHARS UTF-16 units),
`"title"` and `"fileName"`; it must then name a new room. The server checks the
file name's extension (server_py/file_types.py): formats it can't import are
refused, and any accepted extension (.java, .pdf, .docx, .md, .csv, ...) is
stored with the room; snapshots then carry it as `"fileType"` (e.g. "java").
`{"type": "file_type", "docId", "fileName"}` asks which original format the
joined document has; the reply `{"type": "file_type", "docId", "fileType"}`
gives the uploaded file's stored type or, failing that, the type of
`fileName`'s extension ("" when it has no accepted extension).
`{"type": "rooms_status", "docIds": [...]}` needs no join (the home screen
sends it): the reply `{"type": "rooms_status", "rooms": [{"docId", "people":
[{"siteId", "name", "status"}]}]}` lists who is in each named room right now,
leaving out empty rooms; at most MAX_STATUS_ROOMS ids are read. A rejected join
gets `{"type": "error", "code": "invalid_room_id" | "room_not_found" |
"room_exists" | "invalid_upload" | "unsupported_file" | "upload_too_large", ...}`.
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
from file_types import extension_of, file_type_of, is_unsupported
from snapshot import dumps, snapshot_to_dict

MAX_FRAME_BYTES = 1024 * 1024  # 1 MiB per WebSocket frame
_DOC_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_UPLOAD_CHARS = 50_000  # every char is a stored node (~115 bytes on disk, see #4)
MAX_TITLE_CHARS = 120
MAX_STATUS_ROOMS = 100  # rooms one rooms_status request may ask about
_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")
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
            snap = self.hub.get_snapshot(session.doc_id) if session.doc_id else None
            if snap is not None:
                await session.ws.send(dumps({
                    "type": "sync",
                    "docId": session.doc_id,
                    "snapshot": snapshot_to_dict(snap),
                }))
        elif mtype == "file_type":
            if session.doc_id and msg.get("docId") == session.doc_id:
                await session.ws.send(dumps({
                    "type": "file_type",
                    "docId": session.doc_id,
                    "fileType": self.hub.file_type_for(session.doc_id, msg.get("fileName")),
                }))
        elif mtype == "rooms_status":
            doc_ids = msg.get("docIds")
            if isinstance(doc_ids, list):
                valid = [d for d in doc_ids[:MAX_STATUS_ROOMS]
                         if isinstance(d, str) and _DOC_ID.match(d)]
                await session.ws.send(dumps({
                    "type": "rooms_status",
                    "rooms": self.hub.rooms_status(valid),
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
        if not isinstance(doc_id, str) or not _DOC_ID.match(doc_id):
            log(f"[Session {session.id}] join: missing or invalid docId.")
            await self.send_error(session, "invalid_room_id",
                                  "Room ids are 1-64 letters, digits, '-' or '_'.", doc_id)
            return
        create = msg.get("create") is True
        if create and "text" in msg:
            if not await self.create_from_upload(session, doc_id, msg):
                return
        # Only an explicit create may make a new room; a typo must not (#44).
        elif self.hub.open_room(doc_id, create=create) is None:
            log(f'[Session {session.id}] join: room "{doc_id}" not found.')
            await self.send_error(session, "room_not_found", "Room not found.", doc_id)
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

        snap = self.hub.join(doc_id, session)  # the room is open, so never None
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

    async def create_from_upload(self, session: Session, doc_id: str, msg: dict) -> bool:
        """Create a room from uploaded text. Returns False (after replying with
        an error) if the upload is rejected."""
        text, title = msg.get("text"), msg.get("title", "")
        if not isinstance(text, str) or "\0" in text or not isinstance(title, str):
            await self.send_error(session, "invalid_upload", "The file could not be read as text.", doc_id)
            return False
        if len(text.encode("utf-16-le", "surrogatepass")) // 2 > MAX_UPLOAD_CHARS:
            await self.send_error(session, "upload_too_large",
                                  f"Files can have at most {MAX_UPLOAD_CHARS:,} characters.", doc_id)
            return False
        if self.hub.room_exists(doc_id):
            await self.send_error(session, "room_exists", "A room with this id already exists.", doc_id)
            return False
        title = _CONTROL_CHARS.sub("", title).strip()[:MAX_TITLE_CHARS]
        # The server, not the client, decides which files are accepted and
        # which original format the document keeps
        file_name = msg.get("fileName")
        file_name = file_name if isinstance(file_name, str) else title
        if is_unsupported(file_name):
            await self.send_error(session, "unsupported_file",
                                  f".{extension_of(file_name)} files can't be imported. Upload a PDF, "
                                  "Word (.docx), text, Markdown or code file.", doc_id)
            return False
        file_type = file_type_of(file_name)
        self.hub.create_room_with_text(doc_id, title, text, file_type)
        kind = f"a .{file_type} file" if file_type else "a file without an extension"
        log(f'[Session {session.id}] Created doc "{doc_id}" from an upload ({kind}).')
        return True

    @staticmethod
    async def send_error(session: Session, code: str, message: str, doc_id=None) -> None:
        reply = {"type": "error", "code": code, "message": message}
        if isinstance(doc_id, str):
            reply["docId"] = doc_id[:64]
        await session.ws.send(dumps(reply))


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
