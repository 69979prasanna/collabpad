"""The home screen's "Live now": `rooms_status` says who is in each room."""


async def status(client, doc_ids):
    await client.send(type="rooms_status", docIds=doc_ids)
    reply = await client.recv_type("rooms_status")
    return {room["docId"]: room["people"] for room in reply["rooms"]}


async def test_lists_the_people_in_each_room_without_joining(server):
    ada = await server.client()
    await ada.join("live-a", name="Ada")
    bob = await server.client()
    await bob.join("live-a", name="Bob")
    cy = await server.client()
    await cy.join("live-b", name="Cy")

    home = await server.client()  # never joins a room
    rooms = await status(home, ["live-a", "live-b"])
    assert sorted(p["name"] for p in rooms["live-a"]) == ["Ada", "Bob"]
    assert [p["name"] for p in rooms["live-b"]] == ["Cy"]
    assert all(isinstance(p["siteId"], int) and p["siteId"] > 0 for p in rooms["live-a"])


async def test_empty_unknown_and_invalid_rooms_are_left_out(server):
    a = await server.client()
    await a.join("was-here", name="Ada")
    await a.close()
    home = await server.client()
    rooms = await status(home, ["was-here", "never-made", "../etc", 7, None])
    assert rooms == {}


async def test_someone_leaving_drops_out_of_the_status(server):
    ada = await server.client()
    await ada.join("leave-me", name="Ada")
    bob = await server.client()
    await bob.join("leave-me", name="Bob")
    await bob.close()
    home = await server.client()
    assert [p["name"] for p in (await status(home, ["leave-me"]))["leave-me"]] == ["Ada"]


async def test_a_request_without_a_list_gets_no_reply(server):
    home = await server.client()
    await home.send(type="rooms_status", docIds="live-a")
    assert await home.expect_silence() is None


async def test_the_status_uses_the_name_from_the_latest_presence(server):
    ada = await server.client()
    joined = await ada.join("renamed", name="Engineer-825")
    site = joined["siteId"]
    await ada.send(type="presence", docId="renamed", siteId=site, name=f"Engineer-{site}", status="online")
    await ada.send(type="presence", docId="renamed", siteId=site, name="x" * 61, status="online")
    await ada.send(type="presence", docId="renamed", siteId=site, name="bad\nname", status="online")
    home = await server.client()
    assert [p["name"] for p in (await status(home, ["renamed"]))["renamed"]] == [f"Engineer-{site}"]
