"""
Shared pytest setup for all CollabPad server tests.

Layers (see tests/README.md):
  tests/unit  - one function / class at a time, no network, uses fakes
  tests/api   - real WebSocket server in-process: message in, reply out
  client/e2e  - Playwright, real browser against the real app (run with npm)
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER_DIR = os.path.join(ROOT, "server_py")
TESTS_DIR = os.path.dirname(os.path.abspath(__file__))

# server_py is a flat folder of modules (packaging is tracked in issue #23).
for path in (SERVER_DIR, TESTS_DIR):
    if path not in sys.path:
        sys.path.insert(0, path)


def pytest_collection_modifyitems(config, items):
    """Tag tests by layer from their folder, so `pytest -m unit` / `-m api` work."""
    import pytest

    for item in items:
        parts = item.path.parts
        if "unit" in parts:
            item.add_marker(pytest.mark.unit)
        elif "api" in parts:
            item.add_marker(pytest.mark.api)
