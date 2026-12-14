"""
server_py/main.py
-----------------
CollabPad real-time WebSocket server.

Usage:
    python server_py/main.py [port] [dataDir]

Defaults: port 8080, dataDir data/documents. JSON wire protocol:
join / joined / op / cursor / presence / sync_req / load / sync / save / saved /
file_type / room_* / room / doc_added / rooms_status / error.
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

Rooms (server_py/rooms.py) hold several documents; none of these needs a join:
`room_open` {roomId} -> `room` {room, docId} and the connection is then sent
every change to that room. `roomId` may be an old document id (see rooms.py).
`room_create` {roomId, name} makes an empty room; with docId and title (and
text, fileName for an uploaded file) it also makes a first document. On an open room:
`room_add_doc` {roomId, docId, title[, text, fileName]} (the sender also gets
`doc_added` {roomId, docId}), `room_rename` {roomId, name}, `room_rename_doc`
{roomId, docId, title} and `room_remove_doc` {roomId, docId}; each change is
sent to everyone who opened the room as `room` {room}. A room is
{roomId, name, createdAt, documents: [{docId, title, createdAt}]}. Room errors
carry "roomId" and a code: invalid_room_id, room_not_found, room_exists,
doc_exists, not_in_room, doc_not_found, room_full, or an upload code.
`{"type": "rooms_status", "roomIds": [...]}` (the home screen) answers
`{"type": "rooms_status", "rooms": [{"roomId", "name", "documents": n,
"people": [{"siteId", "name", "status", "docId", "docTitle"}]}]}` for each
room it knows; at most MAX_STATUS_ROOMS ids are read. A rejected join
gets `{"type": "error", "code": "invalid_room_id" | "room_not_found" |
"room_exists" | "invalid_upload" | "unsupported_file" | "upload_too_large", ...}`.
"""
from __future__ import annotations

import asyncio
import itertools
import json
import os
import re
import sys
from typing import Dict

from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from hub import DocumentHub, Session
from repository import FileRepository
from rooms import MAX_ROOM_DOCUMENTS, RoomDirectory, RoomDocument, now_ms
from site_ids import SiteIdAllocator
from file_types import extension_of, file_type_of, is_unsupported
from snapshot import dumps, snapshot_to_dict

MAX_FRAME_BYTES = 1024 * 1024  # 1 MiB per WebSocket frame
_DOC_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_UPLOAD_CHARS = 50_000  # every char is a stored node (~115 bytes on disk, see #4)
MAX_TITLE_CHARS = 120
MAX_STATUS_ROOMS = 100  # rooms one rooms_status request may ask about
MAX_ROOM_NAME_CHARS = 80
ROOM_MESSAGES = ("room_open", "room_create", "room_add_doc", "room_rename",
                 "room_rename_doc", "room_remove_doc")
_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")
_session_ids = itertools.count(1)


def log(msg: str) -> None:
    print(msg, flush=True)


def clean_text(value, limit: int) -> str:
    """A name or title from a client: no control characters, trimmed, capped."""
    return _CONTROL_CHARS.sub("", value).strip()[:limit] if isinstance(value, str) else ""


class CollabServer:
    def __init__(self, hub: DocumentHub, site_ids: SiteIdAllocator, rooms: RoomDirectory):
        self.hub = hub
        self.site_ids = site_ids
        self.rooms = rooms
        self.watchers: Dict[str, Dict[int, Session]] = {}  # roomId -> sessions sent its changes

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
            self.unwatch(session)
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
        elif mtype in ROOM_MESSAGES:
            await self.handle_room_message(session, mtype, msg)
        elif mtype == "rooms_status":
            room_ids = msg.get("roomIds")
            if isinstance(room_ids, list):
                await session.ws.send(dumps({
                    "type": "rooms_status",
                    "rooms": self.rooms_status(room_ids[:MAX_STATUS_ROOMS]),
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

    @staticmethod
    def check_upload(msg: dict):
        """Validate an uploaded file: (title, text, file_type) or an error
        (code, message). The server, not the client, decides which files are
        accepted and which original format the document keeps."""
        text, title = msg.get("text"), msg.get("title", "")
        if not isinstance(text, str) or "\0" in text or not isinstance(title, str):
            return None, ("invalid_upload", "The file could not be read as text.")
        if len(text.encode("utf-16-le", "surrogatepass")) // 2 > MAX_UPLOAD_CHARS:
            return None, ("upload_too_large", f"Files can have at most {MAX_UPLOAD_CHARS:,} characters.")
        title = clean_text(title, MAX_TITLE_CHARS)
        file_name = msg.get("fileName")
        file_name = file_name if isinstance(file_name, str) else title
        if is_unsupported(file_name):
            return None, ("unsupported_file",
                          f".{extension_of(file_name)} files can't be imported. Upload a PDF, "
                          "Word (.docx), text, Markdown or code file.")
        return (title, text, file_type_of(file_name)), None

    async def create_from_upload(self, session: Session, doc_id: str, msg: dict) -> bool:
        """Create a room from uploaded text. Returns False (after replying with
        an error) if the upload is rejected."""
        upload, error = self.check_upload(msg)
        if error is None and self.hub.room_exists(doc_id):
            error = ("room_exists", "A room with this id already exists.")
        if error is not None:
            await self.send_error(session, *error, doc_id)
            return False
        title, text, file_type = upload
        self.hub.create_room_with_text(doc_id, title, text, file_type)
        kind = f"a .{file_type} file" if file_type else "a file without an extension"
        log(f'[Session {session.id}] Created doc "{doc_id}" from an upload ({kind}).')
        return True

    # -- rooms ------------------------------------------------------------
    def watch(self, session: Session, room_id: str) -> None:
        self.unwatch(session)
        session.room_id = room_id
        self.watchers.setdefault(room_id, {})[session.id] = session

    def unwatch(self, session: Session) -> None:
        if session.room_id:
            watching = self.watchers.get(session.room_id, {})
            watching.pop(session.id, None)
            if not watching:
                self.watchers.pop(session.room_id, None)
            session.room_id = ""

    def announce(self, room) -> None:
        """Send a room's new state to everyone who has it open."""
        targets = [s.ws for s in self.watchers.get(room.room_id, {}).values()]
        if targets:
            self.hub.send_many(targets, dumps({"type": "room", "room": room.to_dict()}))

    def make_document(self, msg: dict):
        """Create the document a room_create / room_add_doc asks for:
        (RoomDocument, None) or (None, (code, message))."""
        doc_id = msg.get("docId")
        if not isinstance(doc_id, str) or not _DOC_ID.match(doc_id):
            return None, ("invalid_room_id", "Document ids are 1-64 letters, digits, '-' or '_'.")
        if self.hub.room_exists(doc_id) or doc_id in self.rooms.room_of_doc:
            return None, ("doc_exists", "A document with this id already exists.")
        title = clean_text(msg.get("title"), MAX_TITLE_CHARS)
        if "text" in msg:
            upload, error = self.check_upload(msg)
            if error is not None:
                return None, error
            title, text, file_type = upload
            title = title or "Untitled"
            self.hub.create_room_with_text(doc_id, title, text, file_type)
        else:
            title = title or "Untitled"
            self.hub.open_room(doc_id, create=True).title = title
        return RoomDocument(doc_id, title, now_ms()), None

    async def handle_room_message(self, session: Session, mtype: str, msg: dict) -> None:
        room_id = msg.get("roomId")
        if not isinstance(room_id, str) or not _DOC_ID.match(room_id):
            await self.send_error(session, "invalid_room_id",
                                  "Room ids are 1-64 letters, digits, '-' or '_'.", room_id=room_id)
            return

        if mtype == "room_open":
            room, first_doc = self.rooms.resolve(room_id)
            if room is None:
                await self.send_error(session, "room_not_found", "Room not found.", room_id=room_id)
                return
            self.watch(session, room.room_id)
            await session.ws.send(dumps({"type": "room", "room": room.to_dict(), "docId": first_doc}))
            return

        if mtype == "room_create":
            if self.rooms.resolve(room_id)[0] is not None:
                await self.send_error(session, "room_exists", "A room with this id already exists.",
                                      room_id=room_id)
                return
            doc = None
            if "docId" in msg:
                doc, error = self.make_document(msg)
                if error is not None:
                    await self.send_error(session, *error, room_id=room_id)
                    return
            name = clean_text(msg.get("name"), MAX_ROOM_NAME_CHARS) or "Untitled room"
            room = self.rooms.create(room_id, name, doc)
            what = f'document "{doc.doc_id}"' if doc else "no documents"
            log(f'[Session {session.id}] Created room "{room_id}" with {what}.')
            self.watch(session, room_id)
            await session.ws.send(dumps({"type": "room", "room": room.to_dict(),
                                         "docId": doc.doc_id if doc else ""}))
            return

        # Changes: only to the room this connection has open
        room = self.rooms.get(room_id)
        if room is None or session.room_id != room_id:
            await self.send_error(session, "not_in_room", "Open the room before changing it.", room_id=room_id)
            return

        if mtype == "room_add_doc":
            if len(room.documents) >= MAX_ROOM_DOCUMENTS:
                await self.send_error(session, "room_full",
                                      f"A room can hold at most {MAX_ROOM_DOCUMENTS} documents.", room_id=room_id)
                return
            doc, error = self.make_document(msg)
            if error is not None:
                await self.send_error(session, *error, room_id=room_id)
                return
            self.rooms.add_document(room, doc)
            self.announce(room)
            await session.ws.send(dumps({"type": "doc_added", "roomId": room_id, "docId": doc.doc_id}))
        elif mtype == "room_rename":
            name = clean_text(msg.get("name"), MAX_ROOM_NAME_CHARS)
            if name:
                self.rooms.rename(room, name)
                self.announce(room)
        elif mtype == "room_rename_doc":
            title = clean_text(msg.get("title"), MAX_TITLE_CHARS)
            if title and self.rooms.rename_document(room, msg.get("docId"), title):
                self.announce(room)
            elif title:
                await self.send_error(session, "doc_not_found", "That document is not in this room.",
                                      room_id=room_id)
        elif mtype == "room_remove_doc":
            if self.rooms.remove_document(room, msg.get("docId")):
                self.announce(room)

    def rooms_status(self, room_ids: list) -> list:
        """Name, document count and who is in each named room right now."""
        status = []
        seen = set()
        for some_id in room_ids:
            if not isinstance(some_id, str):
                continue
            room, _ = self.rooms.resolve(some_id)
            if room is None or room.room_id in seen:
                continue
            seen.add(room.room_id)
            people = [
                {"siteId": p.site_id, "name": p.name, "status": p.status,
                 "docId": d.doc_id, "docTitle": d.title}
                for d in room.documents
                for p in self.hub.get_collaborators(d.doc_id)
            ]
            status.append({"roomId": room.room_id, "name": room.name,
                           "documents": len(room.documents), "people": people})
        return status

    @staticmethod
    async def send_error(session: Session, code: str, message: str, doc_id=None, room_id=None) -> None:
        reply = {"type": "error", "code": code, "message": message}
        if isinstance(doc_id, str):
            reply["docId"] = doc_id[:64]
        if isinstance(room_id, str):
            reply["roomId"] = room_id[:64]
        await session.ws.send(dumps(reply))


def create_app(data_dir: str, repository=None) -> CollabServer:
    """Wire up the server. Tests pass a fake repository or a temp data_dir."""
    hub = DocumentHub(repository if repository is not None else FileRepository(data_dir))
    rooms = RoomDirectory(
        os.path.join(data_dir, "rooms") if data_dir else None,
        doc_exists=hub.room_exists,
        doc_title=hub.document_title,
        create_doc=lambda doc_id: hub.open_room(doc_id, create=True),
    )
    return CollabServer(hub, SiteIdAllocator(data_dir), rooms)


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
