"""
server_py/crdt.py
-----------------
RGA CRDT engine for the server: CharId, LamportClock, InsertionOp, DeletionOp,
Character, Sequence, Replica.

Ordering and pending-buffer rules match the browser engine
(client/src/engine/engineBridge.js) exactly, so every replica converges; the
shared vectors in tests/vectors/rga_vectors.json check both. An id -> node dict
keeps lookups O(1), so large documents stay fast.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, NamedTuple, Optional


class CharId(NamedTuple):
    """Unique character id. Ordered by (clock, siteId), like CharId::operator<."""

    site_id: int = 0
    clock: int = 0

    @staticmethod
    def root() -> "CharId":
        return ROOT

    def is_root(self) -> bool:
        return self.site_id == 0 and self.clock == 0

    def sort_key(self):
        return (self.clock, self.site_id)

    def __lt__(self, other):  # type: ignore[override]
        return self.sort_key() < other.sort_key()

    def __gt__(self, other):  # type: ignore[override]
        return self.sort_key() > other.sort_key()

    def __le__(self, other):  # type: ignore[override]
        return self.sort_key() <= other.sort_key()

    def __ge__(self, other):  # type: ignore[override]
        return self.sort_key() >= other.sort_key()


ROOT = CharId(0, 0)


class LamportClock:
    def __init__(self, initial_time: int = 0):
        self.time = initial_time

    def tick(self) -> int:
        self.time += 1
        return self.time

    def update(self, received_time: int) -> None:
        self.time = max(self.time, received_time)


@dataclass(frozen=True)
class InsertionOp:
    id: CharId
    after_id: CharId
    value: str


@dataclass(frozen=True)
class DeletionOp:
    target_id: CharId
    site_id: int = 0
    clock: int = 0


@dataclass(eq=False)  # identity equality: fast list.index lookups
class Character:
    id: CharId
    after_id: CharId = ROOT
    value: str = "\0"
    is_deleted: bool = False


class Sequence:
    """Ordered list of RGA character nodes (tombstones included)."""

    def __init__(self) -> None:
        self._elements: List[Character] = []
        self._by_id: Dict[CharId, Character] = {}

    # -- inspection -------------------------------------------------------
    def contains(self, cid: CharId) -> bool:
        return cid.is_root() or cid in self._by_id

    def get_text(self) -> str:
        return "".join(ch.value for ch in self._elements if not ch.is_deleted)

    def size(self) -> int:
        return len(self._elements)

    def visible_size(self) -> int:
        return sum(1 for ch in self._elements if not ch.is_deleted)

    def characters(self) -> List[Character]:
        return self._elements

    def get_parent_id(self, cid: CharId) -> CharId:
        ch = self._by_id.get(cid)
        return ch.after_id if ch is not None else ROOT

    def get_direct_child_of(self, cid: CharId, parent_id: CharId) -> CharId:
        """Direct child of parent_id on cid's ancestor path, or ROOT if cid is
        outside parent_id's subtree. Same algorithm as Sequence::getDirectChildOf."""
        p = self.get_parent_id(cid)
        if p == parent_id:
            return cid
        child = cid
        while not p.is_root():
            if p == parent_id:
                return child
            child = p
            p = self.get_parent_id(child)
        if p == parent_id:  # both reached root
            return child
        return ROOT

    def _physical_index(self, cid: CharId) -> int:
        ch = self._by_id.get(cid)
        if ch is None:
            return -1
        return self._elements.index(ch)  # identity compare, runs in C

    def find_insert_index(self, new_id: CharId, after_id: CharId) -> int:
        if after_id.is_root():
            i = 0
        else:
            parent_idx = self._physical_index(after_id)
            if parent_idx < 0:
                return len(self._elements)
            i = parent_idx + 1

        elements = self._elements
        while i < len(elements):
            direct_child = self.get_direct_child_of(elements[i].id, after_id)
            if direct_child.is_root():
                break  # left the subtree of after_id
            if new_id > direct_child:
                break  # higher priority: insert before this sibling branch
            i += 1
        return i

    # -- mutation ---------------------------------------------------------
    def insert_after(self, cid: CharId, after_id: CharId, value: str,
                     is_deleted: bool = False) -> bool:
        if self.contains(cid):
            return False
        index = self.find_insert_index(cid, after_id)
        node = Character(cid, after_id, value, is_deleted)
        self._elements.insert(index, node)
        self._by_id[cid] = node
        return True

    def mark_deleted(self, cid: CharId) -> bool:
        if cid.is_root():
            return False
        ch = self._by_id.get(cid)
        if ch is None or ch.is_deleted:
            return False
        ch.is_deleted = True
        return True

    def is_tombstone(self, cid: CharId) -> bool:
        ch = self._by_id.get(cid)
        return bool(ch and ch.is_deleted)

    def load_characters(self, chars: List[Character]) -> None:
        self._elements = [Character(c.id, c.after_id, c.value, c.is_deleted) for c in chars]
        self._by_id = {}
        for ch in self._elements:
            # Keep the first node for a duplicated id, as a linear scan would.
            self._by_id.setdefault(ch.id, ch)


@dataclass
class DocumentSnapshot:
    doc_id: str
    title: str = ""
    clock: int = 0
    characters: List[Character] = field(default_factory=list)
    pending_deletions: List[DeletionOp] = field(default_factory=list)
    # Programming-language extension of the uploaded file ("" = not code).
    # Room metadata only: never used by the CRDT itself.
    file_type: str = ""

    def get_text(self) -> str:
        return "".join(ch.value for ch in self.characters if not ch.is_deleted)


class Replica:
    def __init__(self, site_id: int):
        self.site_id = site_id
        self.clock = LamportClock(0)
        self.sequence = Sequence()
        self.pending_operations: List[InsertionOp] = []
        self.pending_deletions: List[DeletionOp] = []

    # -- inserts ----------------------------------------------------------
    def apply_operation(self, op: InsertionOp) -> bool:
        self.clock.update(op.id.clock)
        if self.sequence.contains(op.id):
            return False  # idempotent

        if not op.after_id.is_root() and not self.sequence.contains(op.after_id):
            if all(p.id != op.id for p in self.pending_operations):
                self.pending_operations.append(op)
            return False

        self.sequence.insert_after(op.id, op.after_id, op.value)
        self._check_pending_deletion(op.id)
        self._try_apply_pending()
        return True

    # -- deletes ----------------------------------------------------------
    def apply_delete(self, op: DeletionOp) -> bool:
        if op.target_id.is_root():
            return False
        self.clock.update(op.clock)
        if self.sequence.contains(op.target_id):
            return self.sequence.mark_deleted(op.target_id)
        if all(p.target_id != op.target_id for p in self.pending_deletions):
            self.pending_deletions.append(op)
        return False

    # -- snapshots --------------------------------------------------------
    def get_text(self) -> str:
        return self.sequence.get_text()

    def create_snapshot(self, doc_id: str = "", title: str = "") -> DocumentSnapshot:
        return DocumentSnapshot(
            doc_id,
            title,
            self.clock.time,
            list(self.sequence.characters()),
            list(self.pending_deletions),
        )

    def load_snapshot(self, snap: DocumentSnapshot) -> None:
        self.sequence.load_characters(snap.characters)
        self.clock = LamportClock(snap.clock)
        self.pending_operations = []
        self.pending_deletions = list(snap.pending_deletions)

    # -- internals --------------------------------------------------------
    def _try_apply_pending(self) -> None:
        progress = True
        while progress:
            progress = False
            remaining = self.pending_operations
            # Apply every unblocked op in order (same order as erasing while iterating).
            self.pending_operations = []
            for op in remaining:
                if op.after_id.is_root() or self.sequence.contains(op.after_id):
                    self.sequence.insert_after(op.id, op.after_id, op.value)
                    self._check_pending_deletion(op.id)
                    progress = True
                else:
                    self.pending_operations.append(op)

    def _check_pending_deletion(self, cid: CharId) -> None:
        for i, pending in enumerate(self.pending_deletions):
            if pending.target_id == cid:
                self.sequence.mark_deleted(cid)
                del self.pending_deletions[i]
                break


def as_char_id(obj: Optional[dict]) -> CharId:
    if not isinstance(obj, dict):
        return ROOT
    return CharId(_as_uint(obj.get("siteId")), _as_uint(obj.get("clock")))


def _as_uint(v) -> int:
    try:
        n = int(v)
    except (TypeError, ValueError):
        return 0
    return n if n > 0 else 0
