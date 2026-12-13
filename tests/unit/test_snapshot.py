"""Unit tests for snapshot JSON (server_py/snapshot.py)."""
import json

from crdt import Character, CharId, DeletionOp, DocumentSnapshot, ROOT
from snapshot import snapshot_from_json, snapshot_to_dict, snapshot_to_json


def sample():
    return DocumentSnapshot(
        doc_id="doc-1", title="Doc", clock=5,
        characters=[
            Character(CharId(1, 1), ROOT, "{", False),
            Character(CharId(1, 2), CharId(1, 1), '"', True),
            Character(CharId(1, 3), CharId(1, 2), "\n", False),
        ],
        pending_deletions=[DeletionOp(CharId(4, 4), 9, 5)],
    )


def test_wire_shape_matches_protocol():
    d = snapshot_to_dict(sample())
    assert list(d) == ["docId", "title", "clock", "characters", "pendingDeletions"]
    assert d["characters"][0] == {"id": {"siteId": 1, "clock": 1},
                                  "afterId": {"siteId": 0, "clock": 0},
                                  "value": "{", "deleted": False}
    assert d["pendingDeletions"][0] == {"targetId": {"siteId": 4, "clock": 4}, "siteId": 9, "clock": 5}


def test_round_trip_with_braces_quotes_and_newlines():
    back = snapshot_from_json(snapshot_to_json(sample()))
    # Character compares by identity (fast lookups), so compare the wire form.
    assert snapshot_to_dict(back) == snapshot_to_dict(sample())
    assert back.get_text() == "{\n"


def test_output_is_compact_ascii_json():
    text = snapshot_to_json(DocumentSnapshot("d", characters=[Character(CharId(1, 1), ROOT, "é")]))
    assert text.isascii() and " " not in text.replace('"title":""', "")
    assert json.loads(text)["characters"][0]["value"] == "é"


def test_reads_raw_control_characters_from_old_files():
    raw = '{"docId":"d","title":"d","clock":1,"characters":[{"id":{"siteId":1,"clock":1},' \
          '"afterId":{"siteId":0,"clock":0},"value":"\x00","deleted":false}]}'
    snap = snapshot_from_json(raw)
    assert snap is not None and snap.characters[0].value == "\x00"


def test_legacy_flat_pending_deletion_form():
    raw = '{"docId":"d","clock":4,"characters":[],"pendingDeletions":[{"siteId":1,"clock":2}]}'
    snap = snapshot_from_json(raw)
    assert snap.pending_deletions == [DeletionOp(CharId(1, 2), 1, 2)]


def test_missing_characters_is_an_empty_document():
    snap = snapshot_from_json('{"docId":"d"}')
    assert snap.characters == [] and snap.clock == 0 and snap.title == ""


def test_invalid_input_returns_none():
    assert snapshot_from_json("not json") is None
    assert snapshot_from_json("[]") is None
    assert snapshot_from_json('{"title":"no id"}') is None
    assert snapshot_from_json('{"docId":""}') is None


def test_file_type_is_written_only_when_set_and_survives_a_round_trip():
    snap = sample()
    assert "fileType" not in snapshot_to_dict(snap)  # older output is unchanged
    snap.file_type = "java"
    d = snapshot_to_dict(snap)
    assert d["fileType"] == "java"
    assert snapshot_from_json(json.dumps(d)).file_type == "java"


def test_a_stored_file_type_that_is_not_accepted_is_ignored():
    d = snapshot_to_dict(sample())
    for bad in ("png", "../../etc", "2", "", 7, None):
        d["fileType"] = bad
        assert snapshot_from_json(json.dumps(d)).file_type == ""
