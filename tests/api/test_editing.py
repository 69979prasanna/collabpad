"""
API tests: collaborative editing through the server — relay, convergence,
duplicates, out-of-order delivery and deletion.
"""
from wsclient import visible


async def test_two_clients_see_each_others_edits(server):
    a, b = await server.client(), await server.client()
    await a.join("room")
    await b.join("room")
    await a.insert("room", 1, 1, (0, 0), "X")
    assert (await b.recv_type("op"))["op"]["value"] == "X"
    await b.insert("room", 2, 2, (1, 1), "Y")
    assert (await a.recv_type("op"))["op"]["value"] == "Y"
    assert visible(await a.snapshot("room")) == "XY"


async def test_concurrent_inserts_converge_deterministically(server):
    a, b = await server.client(), await server.client()
    await a.join("room")
    await b.join("room")
    await a.insert("room", 81, 1, (0, 0), "P")
    await b.recv_type("op")
    # Both insert right after 'P' at the same Lamport clock: higher site wins the left slot.
    await a.insert("room", 81, 2, (81, 1), "1")
    await b.insert("room", 82, 2, (81, 1), "2")
    await a.recv_type("op")
    await b.recv_type("op")
    assert visible(await a.snapshot("room")) == "P21"


async def test_duplicate_op_is_idempotent(server):
    c = await server.client()
    await c.join("room")
    for _ in range(3):
        await c.insert("room", 1, 1, (0, 0), "A")
    assert visible(await c.snapshot("room")) == "A"


async def test_out_of_order_ops_resolve(server):
    c = await server.client()
    await c.join("room")
    await c.insert("room", 1, 3, (1, 2), "C")
    await c.insert("room", 1, 2, (1, 1), "B")
    assert visible(await c.snapshot("room")) == ""  # parents missing, buffered
    await c.insert("room", 1, 1, (0, 0), "A")
    assert visible(await c.snapshot("room")) == "ABC"


async def test_deletes_are_relayed_and_applied(server):
    a, b = await server.client(), await server.client()
    await a.join("room")
    await b.join("room")
    for i, ch in enumerate("HELLO", start=1):
        await a.insert("room", 1, i, (1, i - 1) if i > 1 else (0, 0), ch)
    await a.delete("room", 1, 6, (1, 4))
    await a.delete("room", 1, 7, (1, 3))
    targets = []
    while len(targets) < 2:
        msg = await b.recv_type("op")
        if "targetId" in msg["op"]:
            targets.append(msg["op"]["targetId"]["clock"])
    assert targets == [4, 3]
    assert visible(await b.snapshot("room")) == "HEO"

    await b.insert("room", 2, 8, (1, 2), "L")
    await b.insert("room", 2, 9, (2, 8), "P")
    assert visible(await a.snapshot("room")) == "HELPO"


async def test_delete_before_insert_tombstones_on_arrival(server):
    c = await server.client()
    await c.join("room")
    await c.delete("room", 4, 11, (4, 10))
    await c.insert("room", 4, 10, (0, 0), "X")
    snap = await c.snapshot("room")
    assert visible(snap) == ""
    assert snap["characters"][0]["deleted"] is True


async def test_duplicate_delete_is_idempotent(server):
    c = await server.client()
    await c.join("room")
    await c.insert("room", 1, 1, (0, 0), "a")
    await c.insert("room", 1, 2, (1, 1), "b")
    await c.delete("room", 1, 3, (1, 1))
    await c.delete("room", 1, 3, (1, 1))
    assert visible(await c.snapshot("room")) == "b"
