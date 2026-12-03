"""Unit tests for server-assigned site ids (server_py/site_ids.py)."""
from site_ids import FIRST_SITE_ID, SiteIdAllocator


def test_new_clients_get_fresh_ids_from_1000(tmp_path):
    a = SiteIdAllocator(str(tmp_path))
    assert a.acquire(1, 0) == FIRST_SITE_ID
    assert a.acquire(2, 0) == FIRST_SITE_ID + 1


def test_legacy_random_ids_are_replaced(tmp_path):
    a = SiteIdAllocator(str(tmp_path))
    assert a.acquire(1, 316) >= FIRST_SITE_ID


def test_unissued_high_id_is_not_trusted(tmp_path):
    a = SiteIdAllocator(str(tmp_path))
    assert a.acquire(1, 5000) == FIRST_SITE_ID


def test_live_id_is_not_shared(tmp_path):
    a = SiteIdAllocator(str(tmp_path))
    first = a.acquire(1, 0)
    assert a.acquire(2, first) != first  # duplicated tab


def test_same_session_keeps_its_id_across_rooms(tmp_path):
    a = SiteIdAllocator(str(tmp_path))
    sid = a.acquire(1, 0)
    assert a.acquire(1, sid) == sid


def test_released_id_can_be_reclaimed_by_reconnect(tmp_path):
    a = SiteIdAllocator(str(tmp_path))
    sid = a.acquire(1, 0)
    a.release_session(1)
    assert a.acquire(2, sid) == sid


def test_counter_survives_restart(tmp_path):
    a = SiteIdAllocator(str(tmp_path))
    issued = [a.acquire(i, 0) for i in range(1, 4)]
    b = SiteIdAllocator(str(tmp_path))
    assert b.acquire(10, 0) == max(issued) + 1
    assert b.acquire(11, issued[0]) == issued[0]  # previously issued id still honoured


def test_corrupt_state_file_falls_back_safely(tmp_path):
    (tmp_path / "site-ids.state").write_text("garbage")
    assert SiteIdAllocator(str(tmp_path)).acquire(1, 0) == FIRST_SITE_ID
