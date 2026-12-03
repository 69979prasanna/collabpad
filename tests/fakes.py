"""
Fakes for the things CollabPad talks to outside its own logic, so unit tests
run fast, offline and without touching disk or sockets.

- FakeRepository: in-memory stand-in for FileRepository (the "disk").
- FakeConnection + RecordingBroadcast: stand-ins for websocket connections
  and websockets.broadcast, recording exactly what each client would receive.
"""
from __future__ import annotations

import json
from typing import Dict, List, Optional

from crdt import DocumentSnapshot
from snapshot import snapshot_from_json, snapshot_to_json


class FakeRepository:
    """Stores snapshots as JSON strings in a dict, like the real file layout."""

    def __init__(self, fail_saves: bool = False):
        self.files: Dict[str, str] = {}
        self.save_count = 0
        self.fail_saves = fail_saves

    def save(self, snap: DocumentSnapshot) -> bool:
        if self.fail_saves or not snap.doc_id:
            return False
        self.files[snap.doc_id] = snapshot_to_json(snap)
        self.save_count += 1
        return True

    def load(self, doc_id: str) -> Optional[DocumentSnapshot]:
        raw = self.files.get(doc_id)
        return snapshot_from_json(raw) if raw else None

    def exists(self, doc_id: str) -> bool:
        return doc_id in self.files

    def list_documents(self) -> List[str]:
        return sorted(self.files)

    def visible_text(self, doc_id: str) -> str:
        snap = self.load(doc_id)
        return snap.get_text() if snap else ""


class FakeConnection:
    """Collects every message a client connection would have been sent."""

    def __init__(self, name: str = "client"):
        self.name = name
        self.sent: List[str] = []

    def messages(self) -> List[dict]:
        return [json.loads(m) for m in self.sent]

    def of_type(self, mtype: str) -> List[dict]:
        return [m for m in self.messages() if m.get("type") == mtype]


def recording_broadcast(targets, message: str) -> None:
    """Drop-in for websockets.broadcast that appends to FakeConnection.sent."""
    for conn in targets:
        conn.sent.append(message)
