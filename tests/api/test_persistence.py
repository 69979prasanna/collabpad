"""
API tests: durability. Edits are saved within the hub's save delay (0.5 s)
and always when a room empties, so a restart loses nothing once that window
has passed; old snapshot formats must still load.
"""
import asyncio
import json
import os

from wsclient import visible


def read_doc(server, doc_id):
    with open(os.path.join(server.data_dir, f"{doc_id}.json"), encoding="utf-8") as f:
        return json.load(f)


async def wait_for_disk(server, doc_id, predicate, timeout=3.0):
    """Edits reach disk within the save delay; poll instead of assuming."""
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        try:
            doc = read_doc(server, doc_id)
            if predicate(doc):
                return doc
        except (OSError, ValueError):
            pass
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError(f"{doc_id} not saved as expected within {timeout}s")
        await asyncio.sleep(0.05)


def disk_text(doc):
    return "".join(ch["value"] for ch in doc["characters"])


async def type_text(client, doc, site, text, start=1):
    prev = (0, 0)
    for i, ch in enumerate(text, start=start):
        await client.insert(doc, site, i, prev, ch)
        prev = (site, i)


async def test_edits_are_written_to_disk(server):
    c = await server.client()
    await c.join("doc-save")
    await type_text(c, "doc-save", 1, "Hello")
    await c.snapshot("doc-save")  # round trip: all ops processed
    on_disk = await wait_for_disk(server, "doc-save", lambda d: disk_text(d) == "Hello")
    assert on_disk["clock"] == 5


async def test_document_survives_server_crash_and_restart(server):
    c = await server.client()
    await c.join("doc-restart")
    await type_text(c, "doc-restart", 1, "Hello")
    await c.snapshot("doc-restart")
    await wait_for_disk(server, "doc-restart", lambda d: disk_text(d) == "Hello")

    await server.restart()
    c2 = await server.client()
    joined = await c2.join("doc-restart")
    assert visible(joined["snapshot"]) == "Hello"
    await c2.insert("doc-restart", 1, 6, (1, 5), "!")
    await c2.snapshot("doc-restart")
    await wait_for_disk(server, "doc-restart", lambda d: disk_text(d) == "Hello!")


async def test_deleted_text_does_not_reappear_after_restart(server):
    c = await server.client()
    await c.join("doc-del")
    await type_text(c, "doc-del", 1, "abc")
    await c.delete("doc-del", 1, 4, (1, 2))
    await c.snapshot("doc-del")

    await server.restart()
    c2 = await server.client()
    snap = (await c2.join("doc-del"))["snapshot"]
    assert visible(snap) == "ac"
    assert [ch["deleted"] for ch in snap["characters"]] == [False, True, False]


async def test_reconnecting_client_receives_missed_edits(server):
    a, b = await server.client(), await server.client()
    await a.join("doc-sync")
    await type_text(a, "doc-sync", 1, "SYNC")
    await b.join("doc-sync")
    await b.close()
    await a.insert("doc-sync", 1, 5, (1, 4), "+")
    await a.snapshot("doc-sync")

    back = await server.client()
    assert visible((await back.join("doc-sync"))["snapshot"]) == "SYNC+"


async def test_legacy_snapshot_without_deletion_fields_loads(server):
    os.makedirs(server.data_dir, exist_ok=True)
    legacy = {"docId": "doc-legacy", "title": "doc-legacy", "clock": 3, "characters": [
        {"id": {"siteId": 1, "clock": i}, "afterId": {"siteId": 1 if i > 1 else 0, "clock": i - 1},
         "value": ch} for i, ch in enumerate("OLD", start=1)]}
    with open(os.path.join(server.data_dir, "doc-legacy.json"), "w", encoding="utf-8") as f:
        json.dump(legacy, f)

    c = await server.client()
    assert visible((await c.join("doc-legacy"))["snapshot"]) == "OLD"
    await c.delete("doc-legacy", 9, 4, (1, 2))
    assert visible(await c.snapshot("doc-legacy")) == "OD"


async def test_create_makes_an_empty_document(server):
    c = await server.client()
    await c.join("brand-new", create=True)
    assert read_doc(server, "brand-new")["characters"] == []


async def test_plain_join_of_unknown_room_writes_no_file(server):
    c = await server.client()
    await c.send(type="join", docId="typo-room", siteId=0)
    assert (await c.recv(2.0))["type"] == "error"
    assert not os.path.exists(os.path.join(server.data_dir, "typo-room.json"))
