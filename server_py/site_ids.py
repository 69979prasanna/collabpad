"""
server_py/site_ids.py
---------------------
Server-assigned CRDT site ids.

Every character id is (siteId, clock). If two live clients share a siteId they
can mint the same id at the same Lamport clock, and the second insert is then
silently dropped as a "duplicate". So the server, not the client, hands out
site ids:

* Ids come from a counter persisted in <dataDir>/site-ids.state and are never
  reused, even across restarts.
* They start at FIRST_SITE_ID, above the 100-999 range older clients picked at
  random, so they can never clash with ids already stored in documents.
* A client may keep a requested id only if this server issued it and no other
  live connection currently holds it (e.g. a duplicated browser tab that copied
  sessionStorage gets a fresh id).
"""
from __future__ import annotations

import os
from typing import Dict

FIRST_SITE_ID = 1000
MAX_SITE_ID = 0xFFFFFFFF  # siteId is uint32 in the snapshot format / WASM core
STATE_FILE = "site-ids.state"  # not *.json, so it is never listed as a document


class SiteIdAllocator:
    def __init__(self, data_dir: str):
        self._path = os.path.join(data_dir, STATE_FILE)
        self._next = FIRST_SITE_ID
        self._owners: Dict[int, int] = {}  # live siteId -> sessionId
        try:
            with open(self._path, "r", encoding="ascii") as f:
                self._next = max(FIRST_SITE_ID, int(f.read().strip()))
        except (OSError, ValueError):
            pass

    def _persist(self) -> None:
        tmp = self._path + ".tmp"
        try:
            os.makedirs(os.path.dirname(self._path) or ".", exist_ok=True)
            with open(tmp, "w", encoding="ascii") as f:
                f.write(str(self._next))
            os.replace(tmp, self._path)
        except OSError as e:
            print(f"[SiteIds] WARNING: could not persist site id counter: {e}", flush=True)

    def _issued(self, site_id: int) -> bool:
        return FIRST_SITE_ID <= site_id < self._next

    def acquire(self, session_id: int, requested: int) -> int:
        """Returns the site id this session must use, registering it as live."""
        owner = self._owners.get(requested)
        if self._issued(requested) and owner in (None, session_id):
            site_id = requested
        else:
            if self._next > MAX_SITE_ID:
                raise RuntimeError("site id space exhausted")
            site_id = self._next
            self._next += 1
            self._persist()
        self.release_session(session_id, keep=site_id)
        self._owners[site_id] = session_id
        return site_id

    def release_session(self, session_id: int, keep: int = -1) -> None:
        for sid in [s for s, owner in self._owners.items() if owner == session_id and s != keep]:
            del self._owners[sid]
