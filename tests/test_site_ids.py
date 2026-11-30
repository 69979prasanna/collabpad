#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tests/test_site_ids.py
----------------------
Server-assigned site ids (prevents silent CharId collisions between clients).

Verifies:
  1. Legacy/random client ids are replaced by server-issued ids (>= 1000).
  2. Two clients asking for the same id get different ids.
  3. A client reconnecting with its issued id keeps it once the old session is gone.
  4. A duplicated tab asking for an id held by a live session gets a fresh one.
  5. The leave/offline presence event carries the assigned id.
  6. The id counter survives a server restart (no id is ever reissued).
  7. Two clients that originally shared an id both get their concurrent edit kept.

Usage: python tests/test_site_ids.py [port]
"""
import os
os.environ.setdefault("PYTHONIOENCODING", "utf-8")

import asyncio
import json
import shutil
import subprocess
import sys
import time

import websockets

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8097
URI = f"ws://127.0.0.1:{PORT}"
TEST_DATA_DIR = os.path.join(os.getcwd(), "data", "test_site_ids")
SERVER_CMD = [sys.executable, os.path.join(os.getcwd(), "server_py", "main.py")]

PASS = "\033[32mPASS\033[0m"
FAIL = "\033[31mFAIL\033[0m"
failures = 0


def check(label, condition, detail=""):
    global failures
    print(f"  [{PASS if condition else FAIL}] {label}" + (f" -- {detail}" if detail else ""), flush=True)
    if not condition:
        failures += 1


def start_server():
    proc = subprocess.Popen(SERVER_CMD + [str(PORT), TEST_DATA_DIR],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc


def stop_server(proc):
    proc.kill()
    try:
        proc.wait(timeout=2.0)
    except Exception:
        pass
    time.sleep(0.3)


async def wait_ready(retries=30):
    for _ in range(retries):
        try:
            async with websockets.connect(URI):
                return True
        except Exception:
            await asyncio.sleep(0.2)
    return False


async def recv_type(ws, mtype, timeout=2.0):
    """Next message of the given type (skipping others), or None."""
    try:
        while True:
            msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))
            if msg.get("type") == mtype:
                return msg
    except Exception:
        return None


async def join(ws, doc, site_id, name="t"):
    await ws.send(json.dumps({"type": "join", "docId": doc, "siteId": site_id, "name": name}))
    return await recv_type(ws, "joined")


def insert(doc, site_id, clock, after, value):
    return json.dumps({"type": "op", "docId": doc, "siteId": site_id, "op": {
        "id": {"siteId": site_id, "clock": clock},
        "afterId": {"siteId": after[0], "clock": after[1]},
        "value": value,
    }})


async def run_tests():
    shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)
    proc = start_server()
    try:
        check("Server started", await wait_ready())

        print("\n=== 1-2: legacy ids replaced, shared request gets distinct ids ===")
        async with websockets.connect(URI) as a, websockets.connect(URI) as b:
            ja = await join(a, "sites", 316)
            jb = await join(b, "sites", 316)
            sa, sb = ja and ja.get("siteId"), jb and jb.get("siteId")
            check("joined carries a server-assigned siteId", isinstance(sa, int) and isinstance(sb, int))
            check("Legacy id 316 replaced by an id >= 1000", isinstance(sa, int) and sa >= 1000, f"got {sa}")
            check("Two clients requesting the same id get different ids", sa != sb, f"{sa} vs {sb}")

            print("\n=== 4: duplicated tab requests a live id ===")
            async with websockets.connect(URI) as dup:
                jd = await join(dup, "sites", sa)
                check("Duplicate of a live id gets a fresh id", jd and jd["siteId"] not in (sa, sb),
                      f"got {jd and jd.get('siteId')}")

            print("\n=== 5: leave presence carries the assigned id ===")
            await b.close()
            leave = None
            for _ in range(5):  # the duplicate tab's own leave event may arrive first
                leave = await recv_type(a, "presence")
                if leave is None or leave.get("siteId") == sb:
                    break
            check("Leave event names the assigned siteId",
                  leave is not None and leave.get("event") == "leave" and leave.get("siteId") == sb,
                  f"got {leave}")

        print("\n=== 3: reconnect keeps an issued id ===")
        await asyncio.sleep(0.2)  # let the server process the closes
        async with websockets.connect(URI) as again:
            jr = await join(again, "sites", sa)
            check("Reconnecting client keeps its issued id", jr and jr["siteId"] == sa,
                  f"asked {sa}, got {jr and jr.get('siteId')}")

        print("\n=== 6: counter survives restart ===")
        highest = max(sa, sb, jd["siteId"])
        stop_server(proc)
        proc = start_server()
        check("Server restarted", await wait_ready())
        async with websockets.connect(URI) as fresh, websockets.connect(URI) as back:
            jf = await join(fresh, "sites", 0)
            jk = await join(back, "sites", sa)
            check("New id after restart is never a reissue", jf and jf["siteId"] > highest,
                  f"got {jf and jf.get('siteId')}, highest before {highest}")
            check("Issued id still honoured after restart", jk and jk["siteId"] == sa)

        print("\n=== 7: formerly colliding clients both keep concurrent edits ===")
        async with websockets.connect(URI) as c1, websockets.connect(URI) as c2:
            s1 = (await join(c1, "collide", 500))["siteId"]
            s2 = (await join(c2, "collide", 500))["siteId"]
            # Same Lamport clock, same parent: with a shared siteId the 2nd was dropped.
            await c1.send(insert("collide", s1, 1, (0, 0), "A"))
            await c2.send(insert("collide", s2, 1, (0, 0), "B"))
            await asyncio.sleep(0.4)
            await c1.send(json.dumps({"type": "sync_req", "docId": "collide"}))
            sync = await recv_type(c1, "sync")
            text = "".join(ch["value"] for ch in sync["snapshot"]["characters"] if not ch["deleted"]) if sync else ""
            check("Both concurrent inserts survive", sorted(text) == ["A", "B"], f"text={text!r}")
    finally:
        stop_server(proc)
        shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)

    print("\n" + "=" * 60)
    print(f"  {'ALL SITE ID TESTS PASSED' if failures == 0 else f'{failures} FAILURE(S)'}")
    print("=" * 60)
    return failures


if __name__ == "__main__":
    sys.exit(1 if asyncio.run(run_tests()) else 0)
