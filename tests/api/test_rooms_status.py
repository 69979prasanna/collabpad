"""The home screen's "Live now": `rooms_status` says who is in each room."""


async def status(client, room_ids):
    await client.send(type="rooms_status", roomIds=room_ids)
    reply = await client.recv_type("rooms_status")
    return {room["roomId"]: room for room in reply["rooms"]}


async def make_room(client, room_id, doc_id, name="Team", title="Notes"):
    await client.send(type="room_create", roomId=room_id, name=name, docId=doc_id, title=title)
    return await client.recv_type("room")


async def test_lists_the_people_in_each_rooms_documents_without_joining(server):
    owner = await server.client()
    await make_room(owner, "team", "team-notes")
    await owner.send(type="room_add_doc", roomId="team", docId="team-plan", title="Plan")
    await owner.recv_type("doc_added")

    ada = await server.client()
    await ada.join("team-notes", name="Ada", create=False)
    bob = await server.client()
    await bob.join("team-plan", name="Bob", create=False)

    home = await server.client()  # never joins anything
    rooms = await status(home, ["team"])
    team = rooms["team"]
    assert team["name"] == "Team" and team["documents"] == 2
    where = {p["name"]: (p["docId"], p["docTitle"]) for p in team["people"]}
    assert where == {"Ada": ("team-notes", "Notes"), "Bob": ("team-plan", "Plan")}
    assert all(isinstance(p["siteId"], int) and p["siteId"] > 0 for p in team["people"])


async def test_empty_rooms_are_listed_and_unknown_or_invalid_ids_left_out(server):
    owner = await server.client()
    await make_room(owner, "quiet", "quiet-doc")
    home = await server.client()
    rooms = await status(home, ["quiet", "never-made", "../etc", 7, None])
    assert list(rooms) == ["quiet"]
    assert rooms["quiet"]["people"] == []


async def test_an_old_document_id_is_reported_as_its_room(server):
    ada = await server.client()
    await ada.join("old-doc", name="Ada")  # a document from before rooms
    home = await server.client()
    rooms = await status(home, ["old-doc"])
    assert [p["name"] for p in rooms["old-doc"]["people"]] == ["Ada"]


async def test_someone_leaving_drops_out_of_the_status(server):
    ada = await server.client()
    await ada.join("leave-me", name="Ada")
    bob = await server.client()
    await bob.join("leave-me", name="Bob")
    await bob.close()
    home = await server.client()
    assert [p["name"] for p in (await status(home, ["leave-me"]))["leave-me"]["people"]] == ["Ada"]


async def test_a_request_without_a_list_gets_no_reply(server):
    home = await server.client()
    await home.send(type="rooms_status", roomIds="team")
    assert await home.expect_silence() is None


async def test_the_status_uses_the_name_from_the_latest_presence(server):
    ada = await server.client()
    joined = await ada.join("renamed", name="Engineer-825")
    site = joined["siteId"]
    await ada.send(type="presence", docId="renamed", siteId=site, name=f"Engineer-{site}", status="online")
    await ada.send(type="presence", docId="renamed", siteId=site, name="x" * 61, status="online")
    await ada.send(type="presence", docId="renamed", siteId=site, name="bad\nname", status="online")
    home = await server.client()
    assert [p["name"] for p in (await status(home, ["renamed"]))["renamed"]["people"]] == [f"Engineer-{site}"]
