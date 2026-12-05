"""Unit tests for DocumentHub using a fake repository and fake connections."""
import asyncio
import json

import pytest

from fakes import FakeConnection, FakeRepository, recording_broadcast
from crdt import DocumentSnapshot
from hub import DocumentHub, Session


@pytest.fixture
def repo():
    return FakeRepository()


@pytest.fixture
def hub(repo):
    return DocumentHub(repo, send_many=recording_broadcast)


def session(sid, site=0, name=""):
    return Session(id=sid, ws=FakeConnection(f"s{sid}"), site_id=site, name=name)


def op_msg(doc, site, clock, after, value):
    msg = {"type": "op", "docId": doc, "siteId": site, "op": {
        "id": {"siteId": site, "clock": clock},
        "afterId": {"siteId": after[0], "clock": after[1]}, "value": value}}
    return json.dumps(msg), msg


def del_msg(doc, site, clock, target):
    msg = {"type": "op", "docId": doc, "siteId": site, "op": {
        "type": "delete", "siteId": site, "clock": clock,
        "targetId": {"siteId": target[0], "clock": target[1]}}}
    return json.dumps(msg), msg


def test_first_join_creates_and_persists_empty_room(hub, repo):
    snap = hub.join("room", session(1, 1000), create=True)
    assert snap.doc_id == "room" and snap.characters == []
    assert repo.exists("room")


def test_join_restores_existing_document(repo):
    first = DocumentHub(repo, send_many=recording_broadcast)
    first.join("room", session(1, 1000), create=True)
    first.broadcast("room", 1, *op_msg("room", 1000, 1, (0, 0), "A"))

    restarted = DocumentHub(repo, send_many=recording_broadcast)
    assert restarted.join("room", session(2, 1001), create=True).get_text() == "A"


def test_broadcast_reaches_others_but_not_sender(hub):
    a, b, c = session(1, 1000), session(2, 1001), session(3, 1002)
    for s in (a, b, c):
        hub.join("room", s, create=True)
    raw, msg = op_msg("room", 1000, 1, (0, 0), "x")
    hub.broadcast("room", a.id, raw, msg)
    assert a.ws.sent == []
    assert b.ws.sent == [raw] and c.ws.sent == [raw]


def test_rooms_are_isolated(hub):
    a, other = session(1, 1000), session(2, 1001)
    hub.join("alpha", a, create=True)
    hub.join("beta", other, create=True)
    hub.broadcast("alpha", a.id, *op_msg("alpha", 1000, 1, (0, 0), "x"))
    assert other.ws.sent == []
    assert hub.get_snapshot("beta").get_text() == ""


def test_ops_update_replica_and_are_persisted(hub, repo):
    hub.join("room", session(1, 1000), create=True)
    hub.broadcast("room", 1, *op_msg("room", 1000, 1, (0, 0), "h"))
    hub.broadcast("room", 1, *op_msg("room", 1000, 2, (1000, 1), "i"))
    assert hub.get_snapshot("room").get_text() == "hi"
    assert repo.visible_text("room") == "hi"


def test_delete_ops_tombstone_and_persist(hub, repo):
    hub.join("room", session(1, 1000), create=True)
    hub.broadcast("room", 1, *op_msg("room", 1000, 1, (0, 0), "h"))
    hub.broadcast("room", 1, *del_msg("room", 1000, 2, (1000, 1)))
    assert hub.get_snapshot("room").get_text() == ""
    assert repo.load("room").characters[0].is_deleted


def test_invalid_ops_are_ignored_but_not_persisted(hub, repo):
    hub.join("room", session(1, 1000), create=True)
    saves = repo.save_count
    for bad in ({"type": "op", "docId": "room"},                       # no op
                {"type": "op", "docId": "room", "op": "nope"},          # wrong type
                {"type": "op", "docId": "room", "op": {"id": {"siteId": 1, "clock": 0},
                                                        "afterId": {}, "value": "x"}},  # clock 0
                {"type": "op", "docId": "room", "op": {"id": {"siteId": 1, "clock": 1},
                                                        "afterId": {}, "value": ""}}):  # empty value
        hub.broadcast("room", 1, json.dumps(bad), bad)
    assert repo.save_count == saves
    assert hub.get_snapshot("room").get_text() == ""


def test_leave_broadcasts_offline_presence(hub):
    a, b = session(1, 1000, "Ann"), session(2, 1001, "Bob")
    hub.join("room", a, create=True)
    hub.join("room", b, create=True)
    hub.leave("room", a.id)
    leave = b.ws.of_type("presence")[-1]
    assert leave == {"type": "presence", "docId": "room", "siteId": 1000,
                     "name": "Ann", "status": "offline", "event": "leave"}
    assert [c.site_id for c in hub.get_collaborators("room")] == [1001]


def test_presence_status_is_tracked(hub):
    a = session(1, 1000, "Ann")
    hub.join("room", a, create=True)
    msg = {"type": "presence", "docId": "room", "status": "editing"}
    hub.broadcast("room", a.id, json.dumps(msg), msg)
    assert hub.get_collaborators("room")[0].status == "editing"


def test_failed_save_is_reported_not_raised(repo):
    failing = FakeRepository(fail_saves=True)
    h = DocumentHub(failing, send_many=recording_broadcast)
    h.join("room", session(1, 1000), create=True)
    h.broadcast("room", 1, *op_msg("room", 1000, 1, (0, 0), "x"))
    assert h.get_snapshot("room").get_text() == "x"  # in memory still correct
    assert failing.files == {}


# -- debounced saving (#4) ---------------------------------------------------

def store_empty_room(repo, doc_id="room"):
    """Store an empty document so the test joins an existing room (this works
    whether or not a plain join may create rooms, see #44)."""
    repo.save(DocumentSnapshot(doc_id, doc_id))


async def test_burst_of_edits_is_saved_once(repo):
    hub = DocumentHub(repo, send_many=recording_broadcast, save_delay=0.05)
    store_empty_room(repo)
    hub.join("room", session(1, 1000))
    saves_before = repo.save_count
    after = (0, 0)
    for clock in range(1, 201):
        hub.broadcast("room", 1, *op_msg("room", 1000, clock, after, "x"))
        after = (1000, clock)
    assert repo.save_count == saves_before  # nothing written yet
    await asyncio.sleep(0.15)
    assert repo.save_count == saves_before + 1
    assert repo.visible_text("room") == "x" * 200


async def test_last_user_leaving_saves_pending_edits_immediately(repo):
    hub = DocumentHub(repo, send_many=recording_broadcast, save_delay=60)
    store_empty_room(repo)
    hub.join("room", session(1, 1000))
    hub.broadcast("room", 1, *op_msg("room", 1000, 1, (0, 0), "A"))
    assert repo.visible_text("room") == ""
    hub.leave("room", 1)
    assert repo.visible_text("room") == "A"
    assert hub.rooms["room"].save_handle is None  # pending timer cancelled


async def test_flush_all_saves_pending_edits_on_shutdown(repo):
    hub = DocumentHub(repo, send_many=recording_broadcast, save_delay=60)
    store_empty_room(repo)
    hub.join("room", session(1, 1000))
    hub.broadcast("room", 1, *op_msg("room", 1000, 1, (0, 0), "B"))
    hub.flush_all()
    assert repo.visible_text("room") == "B"
