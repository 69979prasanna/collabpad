"""
server_py/snapshot.py
---------------------
DocumentSnapshot <-> JSON (the on-disk and on-the-wire snapshot format).

Uses a real JSON parser, so braces or quotes inside character values can never
desynchronise parsing. strict=False accepts the raw control characters (e.g.
NUL) that older snapshot files hold unescaped.
"""
from __future__ import annotations

import json
from typing import Optional

from crdt import Character, CharId, DeletionOp, DocumentSnapshot, as_char_id, _as_uint
from file_types import file_type_of


def _id_json(cid: CharId) -> dict:
    return {"siteId": cid.site_id, "clock": cid.clock}


def snapshot_to_dict(snap: DocumentSnapshot) -> dict:
    out = _snapshot_body(snap)
    if snap.file_type:
        out["fileType"] = snap.file_type
    return out


def _snapshot_body(snap: DocumentSnapshot) -> dict:
    return {
        "docId": snap.doc_id,
        "title": snap.title,
        "clock": snap.clock,
        "characters": [
            {
                "id": _id_json(ch.id),
                "afterId": _id_json(ch.after_id),
                "value": ch.value,
                "deleted": ch.is_deleted,
            }
            for ch in snap.characters
        ],
        "pendingDeletions": [
            {"targetId": _id_json(d.target_id), "siteId": d.site_id, "clock": d.clock}
            for d in snap.pending_deletions
        ],
    }


def dumps(obj) -> str:
    """Compact JSON, ASCII-escaped so lone UTF-16 surrogates from JS clients
    still serialise and every output is valid UTF-8."""
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=True)


def snapshot_to_json(snap: DocumentSnapshot) -> str:
    return dumps(snapshot_to_dict(snap))


def _char_value(v) -> str:
    if isinstance(v, str) and v:
        return v[0]
    return "\0"


def snapshot_from_json(text: str) -> Optional[DocumentSnapshot]:
    """Returns None for invalid JSON or a missing/empty docId (as fromJson does)."""
    try:
        data = json.loads(text, strict=False)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    doc_id = data.get("docId")
    if not isinstance(doc_id, str) or not doc_id:
        return None

    title = data.get("title")
    snap = DocumentSnapshot(
        doc_id=doc_id,
        title=title if isinstance(title, str) else "",
        clock=_as_uint(data.get("clock")),
        # Re-checked on load: a hand-edited file can't smuggle in another value
        file_type=file_type_of(f'x.{data.get("fileType")}') if isinstance(data.get("fileType"), str) else "",
    )

    for item in data.get("characters") or []:
        if not isinstance(item, dict):
            continue
        snap.characters.append(
            Character(
                as_char_id(item.get("id")),
                as_char_id(item.get("afterId")),
                _char_value(item.get("value")),
                item.get("deleted") is True,
            )
        )

    for item in data.get("pendingDeletions") or []:
        if not isinstance(item, dict):
            continue
        if "targetId" in item:
            target = as_char_id(item.get("targetId"))
        else:  # legacy flat form: the entry's own siteId/clock is the target
            target = as_char_id(item)
        snap.pending_deletions.append(
            DeletionOp(target, _as_uint(item.get("siteId")), _as_uint(item.get("clock")))
        )

    return snap
