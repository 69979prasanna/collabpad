"""Unit tests for FileRepository (uses pytest's tmp_path, never the real data dir)."""
import os

from crdt import Character, CharId, DocumentSnapshot, ROOT
from repository import FileRepository


def snap(doc_id="doc-1", text="hi"):
    chars, prev = [], ROOT
    for i, ch in enumerate(text, start=1):
        chars.append(Character(CharId(1, i), prev, ch))
        prev = CharId(1, i)
    return DocumentSnapshot(doc_id, doc_id, len(text), chars)


def test_save_then_load(tmp_path):
    repo = FileRepository(str(tmp_path))
    assert repo.save(snap())
    assert repo.exists("doc-1")
    assert repo.load("doc-1").get_text() == "hi"


def test_save_leaves_no_temp_file(tmp_path):
    repo = FileRepository(str(tmp_path))
    repo.save(snap())
    assert sorted(os.listdir(tmp_path)) == ["doc-1.json"]


def test_overwrite_replaces_content(tmp_path):
    repo = FileRepository(str(tmp_path))
    repo.save(snap(text="old"))
    repo.save(snap(text="new!"))
    assert repo.load("doc-1").get_text() == "new!"


def test_doc_id_is_sanitised_to_a_safe_filename(tmp_path):
    assert FileRepository.sanitize_doc_id("../../etc/passwd") == "______etc_passwd"
    assert FileRepository.sanitize_doc_id("") == "unnamed"
    repo = FileRepository(str(tmp_path))
    repo.save(snap(doc_id="../evil"))
    assert os.listdir(tmp_path) == ["___evil.json"]
    assert not (tmp_path.parent / "evil.json").exists()


def test_missing_empty_and_corrupt_files_load_as_none(tmp_path):
    repo = FileRepository(str(tmp_path))
    assert repo.load("nope") is None
    (tmp_path / "empty.json").write_text("")
    (tmp_path / "bad.json").write_text("{not json")
    assert repo.load("empty") is None
    assert repo.load("bad") is None


def test_empty_doc_id_is_refused(tmp_path):
    repo = FileRepository(str(tmp_path))
    assert not repo.save(DocumentSnapshot(""))
    assert not repo.exists("")


def test_list_documents_only_lists_json(tmp_path):
    repo = FileRepository(str(tmp_path))
    repo.save(snap("a"))
    repo.save(snap("b"))
    (tmp_path / "site-ids.state").write_text("1000")
    (tmp_path / "x.tmp").write_text("")
    assert sorted(repo.list_documents()) == ["a", "b"]
