"""Unit tests for which files the server accepts and their file type (server_py/file_types.py)."""
import pytest

from file_types import file_type_of, is_unsupported


@pytest.mark.parametrize("name, expected", [
    # Source code
    ("Hello.java", "java"), ("main.py", "py"), ("prog.c", "c"), ("engine.CPP", "cpp"),
    ("lib.c++", "c++"), ("app.tsx", "tsx"), ("query.sql", "sql"), ("deploy.sh", "sh"),
    (r"C:\fakepath\Main.kt", "kt"), ("src/server.go", "go"),
    # Documents the browser extracts text from
    ("4TH EXP CHEAT.pdf", "pdf"), ("letter.DOCX", "docx"),
    # Prose, data and config
    ("notes.md", "md"), ("readme.txt", "txt"), ("data.csv", "csv"), ("app.log", "log"),
    ("config.yaml", "yaml"), ("package.json", "json"), ("archive.tar.gz", ""),
])
def test_accepted_files_get_their_extension(name, expected):
    assert file_type_of(name) == expected


@pytest.mark.parametrize("name", [
    "photo.png", "song.mp3", "archive.zip", "old.doc", "sheet.xlsx", "slides.pptx", "app.exe",
])
def test_refused_formats_get_no_type(name):
    assert is_unsupported(name)
    assert file_type_of(name) == ""


@pytest.mark.parametrize("name", [
    "Makefile", ".bashrc", "no extension", "", "java", "Release v2.0", "Live Collab Demo",
])
def test_names_without_an_extension_get_no_type(name):
    assert not is_unsupported(name)
    assert file_type_of(name) == ""


def test_non_strings_get_no_type():
    assert file_type_of(None) == ""
    assert file_type_of(42) == ""
    assert file_type_of(["a.py"]) == ""
