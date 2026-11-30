"""
server_py/repository.py
-----------------------
File-backed document repository (ported from the former C++ FileRepository).
One <docId>.json per document under a base directory, written atomically via
a temporary file + os.replace.
"""
from __future__ import annotations

import os
import re
from typing import List, Optional

from crdt import DocumentSnapshot
from snapshot import snapshot_from_json, snapshot_to_json

_UNSAFE = re.compile(r"[^A-Za-z0-9_-]")


class FileRepository:
    def __init__(self, base_dir: str):
        self.base_dir = base_dir
        try:
            os.makedirs(base_dir, exist_ok=True)
            print(f'[FileRepository] Initialized document repository at "{base_dir}"', flush=True)
        except OSError as e:
            print(f"[FileRepository] WARNING: Could not initialize directory {base_dir}: {e}", flush=True)

    @staticmethod
    def sanitize_doc_id(doc_id: str) -> str:
        clean = _UNSAFE.sub("_", doc_id)
        return clean or "unnamed"

    def _path(self, doc_id: str, ext: str = ".json") -> str:
        return os.path.join(self.base_dir, self.sanitize_doc_id(doc_id) + ext)

    def save(self, snap: DocumentSnapshot) -> bool:
        if not snap.doc_id:
            print("[FileRepository] ERROR: Cannot save document with empty docId.", flush=True)
            return False
        tmp_path = self._path(snap.doc_id, ".tmp")
        target = self._path(snap.doc_id)
        try:
            os.makedirs(self.base_dir, exist_ok=True)
            with open(tmp_path, "w", encoding="utf-8", newline="") as f:
                f.write(snapshot_to_json(snap))
            os.replace(tmp_path, target)
        except OSError as e:
            print(f'[FileRepository] ERROR: Failed to save "{snap.doc_id}": {e}', flush=True)
            try:
                os.remove(tmp_path)
            except OSError:
                pass
            return False
        print(
            f'[FileRepository] Saved document "{snap.doc_id}" ({len(snap.characters)} chars, '
            f"clock {snap.clock}) to {target}",
            flush=True,
        )
        return True

    def load(self, doc_id: str) -> Optional[DocumentSnapshot]:
        if not doc_id:
            return None
        path = self._path(doc_id)
        try:
            with open(path, "rb") as f:
                raw = f.read()
        except OSError:
            return None
        if not raw:
            print(f"[FileRepository] WARNING: Document file is empty: {path}", flush=True)
            return None
        # Older C++-written files may hold stray non-UTF-8 bytes; don't fail on them.
        snap = snapshot_from_json(raw.decode("utf-8", errors="replace"))
        if snap is None:
            print(f"[FileRepository] ERROR: Corrupted or invalid JSON in {path}", flush=True)
            return None
        print(
            f'[FileRepository] Loaded document "{doc_id}" ({len(snap.characters)} chars, '
            f"clock {snap.clock}) from {path}",
            flush=True,
        )
        return snap

    def exists(self, doc_id: str) -> bool:
        return bool(doc_id) and os.path.isfile(self._path(doc_id))

    def list_documents(self) -> List[str]:
        try:
            names = os.listdir(self.base_dir)
        except OSError:
            return []
        return [n[:-5] for n in names if n.endswith(".json") and len(n) > 5]
