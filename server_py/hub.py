"""
server_py/hub.py
----------------
Document rooms, presence and CRDT persistence.

Everything runs on one asyncio event loop, so it needs no locking. Each op is
applied to the room's server replica (site 0); changed rooms are saved at most
once per `save_delay` seconds, and always when the last user leaves or the
server shuts down.
"""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Callable, Dict, Iterable, List, Optional

from websockets import broadcast as ws_broadcast

from crdt import (CharId, Character, DeletionOp, DocumentSnapshot, InsertionOp, Replica,
                  as_char_id, _as_uint)
from file_types import file_type_of
from repository import FileRepository
from snapshot import dumps


def utf16_units(text: str) -> List[str]:
    """Split text the way the browser engine does: one node per UTF-16 code
    unit, so an astral character (e.g. an emoji) becomes two surrogate nodes."""
    raw = text.encode("utf-16-le", "surrogatepass")
    return [raw[i:i + 2].decode("utf-16-le", "surrogatepass") for i in range(0, len(raw), 2)]


@dataclass
class Session:
    id: int
    ws: object  # websockets ServerConnection
    doc_id: str = ""
    site_id: int = 0
    name: str = ""


@dataclass
class CollaboratorInfo:
    session_id: int
    site_id: int
    name: str
    color: str = "#6366f1"
    status: str = "online"


@dataclass
class DocumentRoom:
    doc_id: str
    title: str
    replica: Replica
    file_type: str = ""  # extension of an uploaded file (its original format)
    sessions: Dict[int, Session] = field(default_factory=dict)
    collaborators: Dict[int, CollaboratorInfo] = field(default_factory=dict)
    is_dirty: bool = False
    save_handle: Optional[asyncio.TimerHandle] = None  # pending debounced save


MAX_NAME_CHARS = 60  # longest display name kept from a presence message
DEFAULT_SAVE_DELAY = 0.5  # seconds; edits within this window share one disk write


class DocumentHub:
    def __init__(self, repository: Optional[FileRepository] = None,
                 send_many: Callable[[Iterable[object], str], None] = ws_broadcast,
                 save_delay: float = DEFAULT_SAVE_DELAY):
        # send_many delivers one message to many connections; tests pass a fake.
        self.repository = repository
        self.save_delay = save_delay
        self.send_many = send_many
        self.rooms: Dict[str, DocumentRoom] = {}

    # -- rooms ------------------------------------------------------------
    def room_exists(self, doc_id: str) -> bool:
        return doc_id in self.rooms or (self.repository is not None
                                        and self.repository.exists(doc_id))

    @staticmethod
    def snapshot_of(room: DocumentRoom) -> DocumentSnapshot:
        """The room's snapshot, including its room metadata (file type)."""
        snap = room.replica.create_snapshot(room.doc_id, room.title)
        snap.file_type = room.file_type
        return snap

    def create_room_with_text(self, doc_id: str, title: str, text: str,
                              file_type: str = "") -> DocumentRoom:
        """Create a new room whose content is `text` (an uploaded file), written
        by the server replica (site 0) as one chain and saved once. `file_type`
        is the uploaded file's extension, if any."""
        units = utf16_units(text)
        chars = []
        after = CharId.root()
        for clock, value in enumerate(units, start=1):
            cid = CharId(0, clock)
            chars.append(Character(cid, after, value, False))
            after = cid
        room = DocumentRoom(doc_id=doc_id, title=title or doc_id, replica=Replica(0),
                            file_type=file_type)
        room.replica.load_snapshot(DocumentSnapshot(doc_id, room.title, len(units), chars))
        if self.repository is not None:
            self.repository.save(self.snapshot_of(room))
        self.rooms[doc_id] = room
        print(f'[Hub] Created document "{doc_id}" from an upload ({len(units)} characters).',
              flush=True)
        return room

    def open_room(self, doc_id: str, create: bool = False) -> Optional[DocumentRoom]:
        """Return the room, loading it from storage if needed. A room that does
        not exist yet is only created when `create` is true; otherwise None."""
        room = self.rooms.get(doc_id)
        if room is not None:
            return room

        repo = self.repository
        exists = repo is not None and repo.exists(doc_id)
        if not exists and not create:
            return None

        room = DocumentRoom(doc_id=doc_id, title=doc_id, replica=Replica(0))
        if exists:
            snap = repo.load(doc_id)
            if snap is not None:
                room.replica.load_snapshot(snap)
                room.title = snap.title or doc_id
                room.file_type = snap.file_type
                print(f'[Hub] Restored document "{doc_id}" with {len(snap.characters)} '
                      "characters from storage.", flush=True)
        elif repo is not None:
            repo.save(self.snapshot_of(room))
            print(f'[Hub] Created new persistent document room "{doc_id}".', flush=True)

        self.rooms[doc_id] = room
        return room

    def join(self, doc_id: str, session: Session, create: bool = False) -> Optional[DocumentSnapshot]:
        """Add the session to the room and return its snapshot, or None if the
        room does not exist and `create` is false."""
        room = self.open_room(doc_id, create)
        if room is None:
            return None
        room.sessions[session.id] = session
        if session.site_id != 0:
            room.collaborators[session.id] = CollaboratorInfo(
                session_id=session.id,
                site_id=session.site_id,
                name=session.name or f"User {session.site_id}",
            )
        print(f'[Hub] Session {session.id} joined document "{doc_id}". '
              f"Subscribers now: {len(room.sessions)}", flush=True)
        return self.snapshot_of(room)

    def leave(self, doc_id: str, session_id: int) -> None:
        room = self.rooms.get(doc_id)
        if room is None:
            return

        info = room.collaborators.pop(session_id, None)
        if info is not None:
            self.broadcast(doc_id, session_id, dumps({
                "type": "presence",
                "docId": doc_id,
                "siteId": info.site_id,
                "name": info.name,
                "status": "offline",
                "event": "leave",
            }))

        room.sessions.pop(session_id, None)
        print(f'[Hub] Session {session_id} left document "{doc_id}". '
              f"Subscribers remaining: {len(room.sessions)}", flush=True)

        if room.is_dirty and self.repository is not None:
            self.save_document(doc_id)

    # -- messages ---------------------------------------------------------
    def broadcast(self, doc_id: str, sender_id: int, raw: str, msg: Optional[dict] = None) -> None:
        """Relay `raw` unchanged to every other session in the room. `msg` is the
        parsed form; ops update the server replica, presence updates status."""
        room = self.rooms.get(doc_id)
        if room is None:
            return

        if msg is not None:
            mtype = msg.get("type")
            if mtype == "op":
                self._apply_op(room, msg)
            elif mtype == "presence":
                info = room.collaborators.get(sender_id)
                status = msg.get("status")
                if info is not None and status in ("editing", "idle"):
                    info.status = status
                # A tab renames itself once the server assigns its site id
                # ("Engineer-825" -> "Engineer-1001"); keep the current name.
                name = msg.get("name")
                if (info is not None and isinstance(name, str) and name.strip()
                        and len(name) <= MAX_NAME_CHARS and name.isprintable()):
                    info.name = name.strip()

        targets = [s.ws for sid, s in room.sessions.items() if sid != sender_id]
        if targets:
            self.send_many(targets, raw)  # skips connections that are not open

    def _apply_op(self, room: DocumentRoom, msg: dict) -> None:
        op = msg.get("op")
        if not isinstance(op, dict):
            return

        if "targetId" in op or op.get("type") == "delete":
            if "targetId" not in op:
                return
            target = as_char_id(op.get("targetId"))
            op_site = _as_uint(op.get("siteId")) or _as_uint(msg.get("siteId"))
            op_clock = _as_uint(op.get("clock")) or target.clock
            if target.clock > 0:
                room.replica.apply_delete(DeletionOp(target, op_site, op_clock))
                self._persist(room, "delete")
            return

        if "id" not in op or "afterId" not in op:
            return
        cid = as_char_id(op.get("id"))
        after = as_char_id(op.get("afterId"))
        value = op.get("value")
        if cid.clock > 0 and isinstance(value, str) and value and value[0] != "\0":
            room.replica.apply_operation(InsertionOp(cid, after, value[0]))
            self._persist(room, "edit")

    def _persist(self, room: DocumentRoom, what: str) -> None:
        """Mark the room changed and save it soon. Edits arriving within
        `save_delay` seconds share one disk write, so a burst of keystrokes (or
        deleting a large selection) no longer rewrites the file once per
        character and blocks the server (#4)."""
        room.is_dirty = True
        if self.repository is None:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None  # no event loop (unit tests, scripts): save right away
        if loop is None or self.save_delay <= 0:
            self._flush_room(room.doc_id, what)
        elif room.save_handle is None:
            room.save_handle = loop.call_later(self.save_delay, self._flush_room, room.doc_id, what)

    def _flush_room(self, doc_id: str, what: str = "edits") -> None:
        room = self.rooms.get(doc_id)
        if room is None:
            return
        room.save_handle = None
        if room.is_dirty and not self.save_document(doc_id):
            print(f'[Hub] WARNING: Failed to persist {what} to document "{doc_id}"', flush=True)

    # -- persistence helpers ----------------------------------------------
    def file_type_for(self, doc_id: str, file_name: object) -> str:
        """The extension to offer as the document's "original format": an
        uploaded file's stored type wins; otherwise the server checks the
        extension of the name the client shows (`file_name`). Returns "" when
        that name has no accepted extension."""
        room = self.rooms.get(doc_id)
        if room is not None and room.file_type:
            return room.file_type
        return file_type_of(file_name)

    def get_snapshot(self, doc_id: str) -> Optional[DocumentSnapshot]:
        room = self.open_room(doc_id)
        return self.snapshot_of(room) if room else None

    def save_document(self, doc_id: str) -> bool:
        room = self.rooms.get(doc_id)
        if self.repository is None or room is None:
            return False
        if room.save_handle is not None:  # saving now covers the pending save
            room.save_handle.cancel()
            room.save_handle = None
        ok = self.repository.save(self.snapshot_of(room))
        if ok:
            room.is_dirty = False
        return ok

    def flush_all(self) -> None:
        """Save every room with unsaved edits (on shutdown)."""
        for doc_id, room in list(self.rooms.items()):
            if room.is_dirty:
                self.save_document(doc_id)

    def get_collaborators(self, doc_id: str) -> List[CollaboratorInfo]:
        room = self.rooms.get(doc_id)
        return list(room.collaborators.values()) if room else []

    def rooms_status(self, doc_ids: List[str]) -> List[dict]:
        """Who is in each of the given rooms right now (the home screen's
        "Live now"). Rooms nobody is in are left out."""
        status = []
        for doc_id in dict.fromkeys(doc_ids):
            people = self.get_collaborators(doc_id)
            if people:
                status.append({
                    "docId": doc_id,
                    "people": [
                        {"siteId": p.site_id, "name": p.name, "status": p.status}
                        for p in people
                    ],
                })
        return status
