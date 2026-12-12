"""
API-layer fixtures: a real CollabPad WebSocket server started in-process on a
free port with a temporary data directory (helpers live in tests/wsclient.py).
"""
import pytest

from wsclient import LiveServer


@pytest.fixture
async def server(tmp_path):
    srv = LiveServer(tmp_path / "documents")
    await srv.start()
    yield srv
    await srv.stop()
