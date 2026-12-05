"""
API tests: the WebSocket protocol. Message in, reply out — shapes, routing,
isolation, presence and how the server treats bad input.
"""
import asyncio
import json

import pytest
import websockets

from wsclient import visible


async def test_joined_reply_shape(server):
    c = await server.client()
    joined = await c.join("doc-a", name="Ann")
    assert set(joined) == {"type", "docId", "sessionId", "siteId", "title", "clock", "snapshot"}
    assert joined["docId"] == "doc-a" and joined["title"] == "doc-a"
    assert isinstance(joined["sessionId"], int) and joined["siteId"] >= 1000
    assert set(joined["snapshot"]) == {"docId", "title", "clock", "characters", "pendingDeletions"}
    assert joined["snapshot"]["characters"] == []


async def test_ops_are_relayed_unchanged_and_not_echoed(server):
    a, b = await server.client(), await server.client()
    await a.join("room")
    await b.join("room")
    raw = json.dumps({"type": "op", "docId": "room", "siteId": 5,
                      "op": {"id": {"siteId": 5, "clock": 1}, "afterId": {"siteId": 0, "clock": 0},
                             "value": "X"}, "extra": "kept"})
    await a.send_raw(raw)
    got = await b.recv_type("op")
    assert got == json.loads(raw)
    assert await a.expect_silence() is None


async def test_rooms_are_isolated(server):
    a, b, other = await server.client(), await server.client(), await server.client()
    await a.join("alpha")
    await b.join("alpha")
    await other.join("beta")
    await a.insert("alpha", 1, 1, (0, 0), "A")
    await a.send(type="cursor", docId="alpha", siteId=1, cursor={"line": 1, "col": 1})
    assert (await b.recv_type("op"))["op"]["value"] == "A"
    assert (await b.recv_type("cursor"))["cursor"] == {"line": 1, "col": 1}
    assert await other.expect_silence() is None
    assert visible(await other.snapshot("beta")) == ""


async def test_presence_join_and_leave(server):
    watcher, actor = await server.client(), await server.client()
    await watcher.join("room")
    joined = await actor.join("room", name="Actor")
    await actor.send(type="presence", docId="room", siteId=joined["siteId"], name="Actor",
                     status="online")
    online = await watcher.recv_type("presence")
    assert online["name"] == "Actor" and online["status"] == "online"

    await actor.close()
    leave = await watcher.recv_type("presence")
    assert leave == {"type": "presence", "docId": "room", "siteId": joined["siteId"],
                     "name": "Actor", "status": "offline", "event": "leave"}


async def test_sync_and_save_replies(server):
    c = await server.client()
    await c.join("room")
    await c.insert("room", 1, 1, (0, 0), "s")
    snap = await c.snapshot("room")
    assert visible(snap) == "s"
    await c.send(type="save", docId="room")
    assert await c.recv_type("saved") == {"type": "saved", "docId": "room", "status": "ok"}


async def test_messages_before_join_are_ignored(server):
    c = await server.client()
    await c.insert("room", 1, 1, (0, 0), "x")
    await c.send(type="sync_req", docId="room")
    assert await c.expect_silence() is None
    later = await c.join("room")
    assert later["snapshot"]["characters"] == []


async def test_op_for_another_room_is_ignored(server):
    a, b = await server.client(), await server.client()
    await a.join("room")
    await b.join("room")
    await a.insert("not-my-room", 1, 1, (0, 0), "x")
    assert await b.expect_silence() is None


@pytest.mark.parametrize("payload", [
    "not json", "[]", "{}", '{"type": ""}', '{"type": "nope"}', '{"type": 42}',
])
async def test_bad_messages_are_ignored_and_connection_survives(server, payload):
    c = await server.client()
    await c.send_raw(payload)
    assert await c.expect_silence() is None
    assert (await c.join("room"))["type"] == "joined"  # still usable


async def test_binary_frames_are_ignored(server):
    c = await server.client()
    await c.ws.send(b"\x00\x01")
    assert (await c.join("room"))["type"] == "joined"


@pytest.mark.parametrize("doc_id", ["", "has space", "x" * 65, "../etc", "semi;colon", None, 42])
async def test_invalid_room_ids_are_rejected_with_an_error(server, doc_id):
    c = await server.client()
    await c.send(type="join", docId=doc_id, siteId=0, create=True)
    reply = await c.recv(1.0)
    assert reply["type"] == "error" and reply["code"] == "invalid_room_id"
    assert not any(server.app.hub.rooms)


async def test_oversized_frame_closes_connection(server):
    c = await server.client()
    await c.join("room")
    with pytest.raises(websockets.ConnectionClosed):
        await c.ws.send("x" * (1024 * 1024 + 1))
        await c.recv(2.0)


async def test_joining_unknown_room_returns_error_instead_of_creating_it(server):
    c = await server.client()
    await c.send(type="join", docId="typo-room", siteId=0)
    reply = await c.recv(2.0)
    assert reply == {"type": "error", "code": "room_not_found",
                     "message": "Room not found.", "docId": "typo-room"}


async def test_plain_join_enters_an_existing_room(server):
    creator = await server.client()
    await creator.join("shared", create=True)
    joiner = await server.client()
    assert (await joiner.join("shared", create=False))["docId"] == "shared"


async def test_rejected_join_keeps_the_current_room(server):
    a = await server.client()
    b = await server.client()
    await a.join("home")
    await b.join("home")
    await a.send(type="join", docId="nowhere", siteId=0)
    assert (await a.recv(2.0))["code"] == "room_not_found"
    await b.insert("home", 2000, 1, (0, 0), "x")
    assert (await a.recv_type("op"))["docId"] == "home"
