"""Rooms hold several documents (server_py/rooms.py)."""
from wsclient import visible


async def create(client, room_id="r1", doc_id="r1-doc", name="Team room", title="Notes", **extra):
    await client.send(type="room_create", roomId=room_id, name=name, docId=doc_id, title=title, **extra)
    return await client.recv(2.0)


async def open_room(client, room_id):
    await client.send(type="room_open", roomId=room_id)
    return await client.recv(2.0)


async def test_a_new_room_holds_its_first_document(server):
    c = await server.client()
    reply = await create(c)
    assert reply["type"] == "room" and reply["docId"] == "r1-doc"
    room = reply["room"]
    assert room["roomId"] == "r1" and room["name"] == "Team room"
    assert [(d["docId"], d["title"]) for d in room["documents"]] == [("r1-doc", "Notes")]
    # The document is a normal document anyone can join
    other = await server.client()
    assert visible((await other.join("r1-doc", create=False))["snapshot"]) == ""


async def test_everyone_with_the_room_open_sees_new_and_renamed_documents(server):
    ann = await server.client()
    await create(ann)
    bob = await server.client()
    assert (await open_room(bob, "r1"))["room"]["name"] == "Team room"

    await ann.send(type="room_add_doc", roomId="r1", docId="r1-plan", title="Plan")
    for client in (ann, bob):
        room = (await client.recv_type("room"))["room"]
        assert [d["docId"] for d in room["documents"]] == ["r1-doc", "r1-plan"]
    assert (await ann.recv_type("doc_added"))["docId"] == "r1-plan"

    await bob.send(type="room_rename_doc", roomId="r1", docId="r1-plan", title="Q3 plan")
    await bob.send(type="room_rename", roomId="r1", name="Launch")
    await ann.recv_type("room")
    room = (await ann.recv_type("room"))["room"]
    assert room["name"] == "Launch"
    assert room["documents"][1]["title"] == "Q3 plan"


async def test_a_file_can_be_uploaded_into_a_room(server):
    c = await server.client()
    await create(c)
    await c.send(type="room_add_doc", roomId="r1", docId="r1-up", title="main.py",
                 text="print(1)\n", fileName="main.py")
    await c.recv_type("doc_added")
    joined = await (await server.client()).join("r1-up", create=False)
    assert visible(joined["snapshot"]) == "print(1)\n"
    assert joined["snapshot"]["fileType"] == "py"


async def test_unsupported_uploads_and_taken_ids_are_refused(server):
    c = await server.client()
    await create(c)
    await c.send(type="room_add_doc", roomId="r1", docId="r1-img", title="a.png", text="x", fileName="a.png")
    assert (await c.recv_type("error"))["code"] == "unsupported_file"
    await c.send(type="room_add_doc", roomId="r1", docId="r1-doc", title="Again")
    assert (await c.recv_type("error"))["code"] == "doc_exists"
    other = await server.client()
    assert (await create(other))["code"] == "room_exists"


async def test_changes_need_the_room_open_first(server):
    c = await server.client()
    await create(c)
    stranger = await server.client()
    await stranger.send(type="room_add_doc", roomId="r1", docId="sneaky", title="x")
    reply = await stranger.recv_type("error")
    assert reply["code"] == "not_in_room" and reply["roomId"] == "r1"


async def test_a_new_room_can_start_empty(server):
    c = await server.client()
    await c.send(type="room_create", roomId="empty", name="  Fresh  ")
    reply = await c.recv(2.0)
    assert reply["type"] == "room" and reply["docId"] == ""
    assert reply["room"]["name"] == "Fresh" and reply["room"]["documents"] == []
    # Its first document comes later, like any other
    await c.send(type="room_add_doc", roomId="empty", docId="empty-1", title="First")
    room = (await c.recv_type("room"))["room"]
    assert [d["title"] for d in room["documents"]] == ["First"]


async def test_documents_can_be_removed_down_to_none(server):
    c = await server.client()
    await create(c)
    await c.send(type="room_remove_doc", roomId="r1", docId="r1-doc")
    room = (await c.recv_type("room"))["room"]
    assert room["documents"] == []
    # The document's file is kept: it can still be joined by id
    other = await server.client()
    assert (await other.join("r1-doc", create=False))["type"] == "joined"
    # Removing something that is not there changes nothing
    await c.send(type="room_remove_doc", roomId="r1", docId="r1-doc")
    assert await c.expect_silence() is None


async def test_unknown_rooms_are_not_found(server):
    c = await server.client()
    reply = await open_room(c, "nope")
    assert reply["code"] == "room_not_found" and reply["roomId"] == "nope"
    assert (await open_room(c, "../x"))["code"] == "invalid_room_id"


async def test_the_starter_documents_share_one_starter_room(server):
    c = await server.client()
    reply = await open_room(c, "demo")  # an old link to a starter document
    assert reply["room"]["roomId"] == "workspace" and reply["docId"] == "demo"
    assert [d["docId"] for d in reply["room"]["documents"]] == ["demo", "main-cpp", "architecture-notes"]
    assert (await open_room(c, "workspace"))["room"]["name"] == "My workspace"


async def test_an_old_document_becomes_a_room_of_its_own(server):
    a = await server.client()
    await a.join("legacy-doc")
    reply = await open_room(a, "legacy-doc")
    assert reply["room"]["roomId"] == "legacy-doc" and reply["docId"] == "legacy-doc"
    assert [d["docId"] for d in reply["room"]["documents"]] == ["legacy-doc"]


async def test_rooms_survive_a_restart(server):
    c = await server.client()
    await create(c)
    await c.send(type="room_add_doc", roomId="r1", docId="r1-b", title="B")
    await c.recv_type("doc_added")
    await server.restart()
    c2 = await server.client()
    room = (await open_room(c2, "r1"))["room"]
    assert room["name"] == "Team room"
    assert [d["title"] for d in room["documents"]] == ["Notes", "B"]
