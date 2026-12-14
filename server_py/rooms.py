"""
server_py/rooms.py
------------------
Rooms: a named, shareable space holding several documents.

Each document is still its own CRDT document (one <docId>.json, joined with
`join` as before). A room only lists which documents it holds and their
titles, so everyone in the room sees the same documents under the same names.
Rooms are stored as <dataDir>/rooms/<roomId>.json, written atomically.

Rooms that existed before rooms did:
* The starter documents (demo, main-cpp, architecture-notes) live in one
  starter room, STARTER_ROOM_ID ("workspace").
* Any other existing document is wrapped in a room of its own, with the same
  id as the document, the first time it is opened as a room. So old
  `?room=<docId>` links keep working.
"""
from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

ROOM_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
STARTER_ROOM_ID = "workspace"
STARTER_ROOM_NAME = "My workspace"
STARTER_DOCUMENTS = (
    ("demo", "Live Collab Demo"),
    ("main-cpp", "main.cpp"),
    ("architecture-notes", "Architecture Specs"),
)
MAX_ROOM_DOCUMENTS = 200  # a room may also hold none (a new room starts empty)


@dataclass
class RoomDocument:
    doc_id: str
    title: str
    created_at: int = 0  # ms since the epoch

    def to_dict(self) -> dict:
        return {"docId": self.doc_id, "title": self.title, "createdAt": self.created_at}


@dataclass
class Room:
    room_id: str
    name: str
    documents: List[RoomDocument] = field(default_factory=list)
    created_at: int = 0

    def to_dict(self) -> dict:
        return {
            "roomId": self.room_id,
            "name": self.name,
            "createdAt": self.created_at,
            "documents": [d.to_dict() for d in self.documents],
        }

    def find(self, doc_id: str) -> Optional[RoomDocument]:
        return next((d for d in self.documents if d.doc_id == doc_id), None)


def now_ms() -> int:
    return int(time.time() * 1000)


class RoomDirectory:
    """All rooms, kept in memory and saved on every change.

    `doc_exists(doc_id)` and `doc_title(doc_id)` look documents up in the
    document hub, `create_doc(doc_id)` creates an empty one; they are passed
    in so this module does not depend on the hub."""

    def __init__(self, base_dir: Optional[str],
                 doc_exists: Callable[[str], bool],
                 doc_title: Callable[[str], str],
                 create_doc: Callable[[str], None]):
        self.base_dir = base_dir
        self.doc_exists = doc_exists
        self.doc_title = doc_title
        self.create_doc = create_doc
        self.rooms: Dict[str, Room] = {}
        self.room_of_doc: Dict[str, str] = {}
        self._load_all()

    # -- storage ----------------------------------------------------------
    def _path(self, room_id: str) -> str:
        return os.path.join(self.base_dir, f"{room_id}.json")

    def _load_all(self) -> None:
        if not self.base_dir:
            return
        try:
            names = os.listdir(self.base_dir)
        except OSError:
            return
        for name in names:
            if not name.endswith(".json"):
                continue
            room = self._read(name[:-5])
            if room is not None:
                self._remember(room)

    def _read(self, room_id: str) -> Optional[Room]:
        if not ROOM_ID.match(room_id):
            return None
        try:
            with open(self._path(room_id), encoding="utf-8") as f:
                data = json.load(f)
            docs = [
                RoomDocument(str(d["docId"]), str(d.get("title") or d["docId"]), int(d.get("createdAt") or 0))
                for d in data.get("documents", [])
                if isinstance(d, dict) and isinstance(d.get("docId"), str) and ROOM_ID.match(d["docId"])
            ]
            return Room(room_id, str(data.get("name") or room_id), docs, int(data.get("createdAt") or 0))
        except (OSError, ValueError, KeyError, TypeError) as e:
            print(f'[Rooms] Could not read room "{room_id}": {e}', flush=True)
            return None

    def _save(self, room: Room) -> bool:
        if not self.base_dir:
            return True
        target = self._path(room.room_id)
        tmp = target[:-5] + ".tmp"
        try:
            os.makedirs(self.base_dir, exist_ok=True)
            with open(tmp, "w", encoding="utf-8", newline="") as f:
                json.dump(room.to_dict(), f, ensure_ascii=False, indent=1)
            os.replace(tmp, target)
            return True
        except OSError as e:
            print(f'[Rooms] ERROR: could not save room "{room.room_id}": {e}', flush=True)
            return False

    def _remember(self, room: Room) -> None:
        self.rooms[room.room_id] = room
        for d in room.documents:
            self.room_of_doc[d.doc_id] = room.room_id

    def _store(self, room: Room) -> Room:
        self._remember(room)
        self._save(room)
        return room

    # -- lookups ----------------------------------------------------------
    def get(self, room_id: str) -> Optional[Room]:
        return self.rooms.get(room_id)

    def exists(self, room_id: str) -> bool:
        return room_id in self.rooms

    def resolve(self, some_id: str) -> Tuple[Optional[Room], str]:
        """The room an id names, plus the document to show first (or "").

        `some_id` may be a room id, or (old links) a document id: the room
        holding it, the starter room for a starter document, or a new room
        wrapping a document that is in no room yet."""
        if not isinstance(some_id, str) or not ROOM_ID.match(some_id):
            return None, ""
        room = self.rooms.get(some_id)
        if room is not None:
            return room, ""
        if some_id == STARTER_ROOM_ID:
            return self._starter_room(), ""
        owner = self.room_of_doc.get(some_id)
        if owner is not None:
            return self.rooms[owner], some_id
        if any(doc_id == some_id for doc_id, _ in STARTER_DOCUMENTS):
            return self._starter_room(), some_id
        if self.doc_exists(some_id):
            title = self.doc_title(some_id) or some_id
            room = Room(some_id, title, [RoomDocument(some_id, title, now_ms())], now_ms())
            print(f'[Rooms] Wrapped existing document "{some_id}" in a room of its own.', flush=True)
            return self._store(room), some_id
        return None, ""

    def _starter_room(self) -> Room:
        room = self.rooms.get(STARTER_ROOM_ID)
        if room is not None:
            return room
        docs = []
        for doc_id, title in STARTER_DOCUMENTS:
            if not self.doc_exists(doc_id):
                self.create_doc(doc_id)
            docs.append(RoomDocument(doc_id, title, now_ms()))
        return self._store(Room(STARTER_ROOM_ID, STARTER_ROOM_NAME, docs, now_ms()))

    # -- changes ----------------------------------------------------------
    def create(self, room_id: str, name: str, first_doc: Optional[RoomDocument] = None) -> Room:
        """A new room, empty or holding one (already created) document."""
        return self._store(Room(room_id, name, [first_doc] if first_doc else [], now_ms()))

    def add_document(self, room: Room, doc: RoomDocument) -> Room:
        room.documents.append(doc)
        return self._store(room)

    def rename(self, room: Room, name: str) -> Room:
        room.name = name
        return self._store(room)

    def rename_document(self, room: Room, doc_id: str, title: str) -> bool:
        doc = room.find(doc_id)
        if doc is None:
            return False
        doc.title = title
        self._store(room)
        return True

    def remove_document(self, room: Room, doc_id: str) -> bool:
        """Take a document out of the room. The document itself stays in storage."""
        if room.find(doc_id) is None:
            return False
        room.documents = [d for d in room.documents if d.doc_id != doc_id]
        self.room_of_doc.pop(doc_id, None)
        self._store(room)
        return True
