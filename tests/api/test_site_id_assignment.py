"""API tests: server-assigned site ids over the real protocol."""
import asyncio

from wsclient import visible


async def test_clients_get_distinct_server_ids(server):
    a, b = await server.client(), await server.client()
    sa = (await a.join("room", site_id=316))["siteId"]
    sb = (await b.join("room", site_id=316))["siteId"]
    assert sa >= 1000 and sb >= 1000 and sa != sb


async def test_duplicated_tab_gets_a_fresh_id(server):
    a, dup = await server.client(), await server.client()
    sa = (await a.join("room"))["siteId"]
    assert (await dup.join("room", site_id=sa))["siteId"] != sa


async def test_reconnect_keeps_issued_id(server):
    a = await server.client()
    sa = (await a.join("room"))["siteId"]
    await a.close()
    await asyncio.sleep(0.1)
    again = await server.client()
    assert (await again.join("room", site_id=sa))["siteId"] == sa


async def test_ids_are_never_reissued_after_restart(server):
    a = await server.client()
    sa = (await a.join("room"))["siteId"]
    await server.restart()
    fresh, back = await server.client(), await server.client()
    assert (await fresh.join("room"))["siteId"] > sa
    assert (await back.join("room", site_id=sa))["siteId"] == sa


async def test_formerly_colliding_clients_keep_both_edits(server):
    c1, c2 = await server.client(), await server.client()
    s1 = (await c1.join("room", site_id=500))["siteId"]
    s2 = (await c2.join("room", site_id=500))["siteId"]
    await c1.insert("room", s1, 1, (0, 0), "A")
    await c2.insert("room", s2, 1, (0, 0), "B")
    await c1.recv_type("op")
    assert sorted(visible(await c1.snapshot("room"))) == ["A", "B"]
