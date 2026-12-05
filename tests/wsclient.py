"""
WebSocket test client helpers shared by the API tests (tests/api).
"""
import asyncio
import json
from typing import Optional

import websockets

import main as server_main


class Client:
    """Thin JSON wrapper around a websockets client connection."""

    def __init__(self, ws):
        self.ws = ws

    async def send(self, **msg):
        await self.ws.send(json.dumps(msg))

    async def send_raw(self, text: str):
        await self.ws.send(text)

    async def recv(self, timeout: float = 2.0) -> dict:
        return json.loads(await asyncio.wait_for(self.ws.recv(), timeout))

    async def recv_type(self, mtype: str, timeout: float = 2.0) -> dict:
        """Next message of a type, skipping others (e.g. presence chatter)."""
        deadline = asyncio.get_running_loop().time() + timeout
        while True:
            left = deadline - asyncio.get_running_loop().time()
            if left <= 0:
                raise asyncio.TimeoutError(f"no {mtype!r} message within {timeout}s")
            msg = await self.recv(left)
            if msg.get("type") == mtype:
                return msg

    async def expect_silence(self, timeout: float = 0.4) -> Optional[dict]:
        """Returns None if nothing arrives within timeout, else the message."""
        try:
            return await self.recv(timeout)
        except asyncio.TimeoutError:
            return None

    async def join(self, doc_id: str, site_id: int = 0, name: str = "tester",
                   create: bool = True) -> dict:
        """Join (by default creating) a room. Pass create=False for a plain join."""
        await self.send(type="join", docId=doc_id, siteId=site_id, name=name, create=create)
        return await self.recv_type("joined")

    async def insert(self, doc_id, site, clock, after, value):
        await self.send(type="op", docId=doc_id, siteId=site, op={
            "id": {"siteId": site, "clock": clock},
            "afterId": {"siteId": after[0], "clock": after[1]}, "value": value})

    async def delete(self, doc_id, site, clock, target):
        await self.send(type="op", docId=doc_id, siteId=site, op={
            "type": "delete", "siteId": site, "clock": clock,
            "targetId": {"siteId": target[0], "clock": target[1]}})

    async def snapshot(self, doc_id: str) -> dict:
        await self.send(type="sync_req", docId=doc_id)
        return (await self.recv_type("sync"))["snapshot"]

    async def close(self):
        await self.ws.close()


def visible(snapshot: dict) -> str:
    return "".join(c["value"] for c in snapshot["characters"] if not c["deleted"])


class LiveServer:
    """Starts / stops / restarts the server on one data dir and one port."""

    def __init__(self, data_dir):
        self.data_dir = str(data_dir)
        self.port = 0
        self._server = None
        self._clients = []

    async def start(self):
        app = server_main.create_app(self.data_dir)
        self._server = await server_main.start(app, "127.0.0.1", self.port)
        self.port = self._server.sockets[0].getsockname()[1]  # keep port across restarts
        self.app = app

    async def stop(self):
        """Simulates a crash: no final flush, only what was already persisted survives."""
        for c in self._clients:
            await c.close()
        self._clients.clear()
        self._server.close()
        await self._server.wait_closed()

    async def restart(self):
        await self.stop()
        await self.start()

    @property
    def uri(self):
        return f"ws://127.0.0.1:{self.port}"

    async def client(self) -> Client:
        c = Client(await websockets.connect(self.uri, max_size=None))
        self._clients.append(c)
        return c
