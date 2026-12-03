"""Unit tests for the RGA engine in server_py/crdt.py."""
import json
import os

import pytest

from crdt import CharId, DeletionOp, InsertionOp, LamportClock, Replica, Sequence, ROOT

VECTORS = os.path.join(os.path.dirname(__file__), "..", "vectors", "rga_vectors.json")


def ins(replica, site, clock, after, value):
    return replica.apply_operation(InsertionOp(CharId(site, clock), CharId(*after), value))


class TestCharId:
    def test_root_is_zero_zero(self):
        assert CharId.root() == CharId(0, 0) and ROOT.is_root()
        assert not CharId(1, 0).is_root()

    def test_ordered_by_clock_then_site(self):
        assert CharId(9, 1) < CharId(1, 2)  # clock wins
        assert CharId(1, 5) < CharId(2, 5)  # then site
        assert CharId(2, 5) > CharId(1, 5)


class TestLamportClock:
    def test_tick_and_update(self):
        c = LamportClock()
        assert c.tick() == 1 and c.tick() == 2
        c.update(10)
        assert c.time == 10
        c.update(3)
        assert c.time == 10


class TestSequence:
    def test_insert_after_root_and_chain(self):
        s = Sequence()
        assert s.insert_after(CharId(1, 1), ROOT, "a")
        assert s.insert_after(CharId(1, 2), CharId(1, 1), "b")
        assert s.get_text() == "ab"
        assert s.size() == 2 and s.visible_size() == 2

    def test_duplicate_insert_rejected(self):
        s = Sequence()
        s.insert_after(CharId(1, 1), ROOT, "a")
        assert not s.insert_after(CharId(1, 1), ROOT, "z")
        assert s.get_text() == "a"

    def test_mark_deleted_is_idempotent(self):
        s = Sequence()
        s.insert_after(CharId(1, 1), ROOT, "a")
        assert s.mark_deleted(CharId(1, 1))
        assert not s.mark_deleted(CharId(1, 1))
        assert s.is_tombstone(CharId(1, 1))
        assert s.get_text() == "" and s.size() == 1

    def test_root_cannot_be_deleted(self):
        assert not Sequence().mark_deleted(ROOT)

    def test_direct_child_of(self):
        s = Sequence()
        s.insert_after(CharId(1, 1), ROOT, "a")
        s.insert_after(CharId(1, 2), CharId(1, 1), "b")
        s.insert_after(CharId(1, 3), CharId(1, 2), "c")
        assert s.get_direct_child_of(CharId(1, 3), CharId(1, 1)) == CharId(1, 2)
        assert s.get_direct_child_of(CharId(1, 3), ROOT) == CharId(1, 1)
        assert s.get_direct_child_of(CharId(1, 1), CharId(1, 3)) == ROOT  # not a descendant


class TestReplica:
    def test_concurrent_siblings_higher_id_first(self):
        r = Replica(0)
        ins(r, 1, 1, (0, 0), "a")
        ins(r, 2, 1, (0, 0), "b")
        assert r.get_text() == "ba"

    def test_convergence_independent_of_delivery_order(self):
        ops = [(1, 1, (0, 0), "a"), (2, 1, (0, 0), "b"), (3, 2, (1, 1), "c"), (2, 3, (3, 2), "d")]
        forward, backward = Replica(0), Replica(0)
        for op in ops:
            ins(forward, *op)
        for op in reversed(ops):
            ins(backward, *op)
        assert forward.get_text() == backward.get_text()

    def test_out_of_order_insert_is_buffered_then_applied(self):
        r = Replica(0)
        assert not ins(r, 1, 2, (1, 1), "b")
        assert len(r.pending_operations) == 1 and r.get_text() == ""
        assert ins(r, 1, 1, (0, 0), "a")
        assert r.pending_operations == [] and r.get_text() == "ab"

    def test_delete_before_insert_is_buffered(self):
        r = Replica(0)
        assert not r.apply_delete(DeletionOp(CharId(1, 1), 2, 5))
        assert len(r.pending_deletions) == 1
        ins(r, 1, 1, (0, 0), "x")
        assert r.get_text() == "" and r.pending_deletions == []

    def test_clock_advances_to_highest_seen(self):
        r = Replica(0)
        ins(r, 1, 7, (0, 0), "a")
        r.apply_delete(DeletionOp(CharId(1, 7), 1, 12))
        assert r.clock.time == 12

    def test_snapshot_round_trip_preserves_state(self):
        r = Replica(0)
        ins(r, 1, 1, (0, 0), "a")
        ins(r, 1, 2, (1, 1), "b")
        r.apply_delete(DeletionOp(CharId(1, 1), 1, 3))
        r.apply_delete(DeletionOp(CharId(9, 9), 1, 4))  # pending
        snap = r.create_snapshot("doc", "Doc")

        restored = Replica(0)
        restored.load_snapshot(snap)
        assert restored.get_text() == "b"
        assert restored.clock.time == r.clock.time
        assert [c.id for c in restored.sequence.characters()] == [CharId(1, 1), CharId(1, 2)]
        assert restored.pending_deletions == r.pending_deletions


def _load_vectors():
    with open(VECTORS, encoding="utf-8") as f:
        return json.load(f)["vectors"]


@pytest.mark.parametrize("vector", _load_vectors(), ids=lambda v: v["name"])
def test_shared_vectors(vector):
    """Python engine reproduces the shared vectors (the JS engine runs the same file)."""
    r = Replica(0)
    for op in vector["ops"]:
        if op.get("type") == "delete" or "targetId" in op:
            t = op["targetId"]
            r.apply_delete(DeletionOp(CharId(t["siteId"], t["clock"]), op["siteId"], op["clock"]))
        else:
            r.apply_operation(InsertionOp(CharId(op["id"]["siteId"], op["id"]["clock"]),
                                          CharId(op["afterId"]["siteId"], op["afterId"]["clock"]),
                                          op["value"]))
    assert r.get_text() == vector["expectedText"]
    assert [[c.id.site_id, c.id.clock] for c in r.sequence.characters()] == vector["expectedOrder"]
    assert len(r.pending_operations) == vector["expectedPendingOps"]
    assert len(r.pending_deletions) == vector["expectedPendingDeletions"]
