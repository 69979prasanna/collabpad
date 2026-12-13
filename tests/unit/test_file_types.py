"""Unit tests for deciding which uploads are programming files (server_py/file_types.py)."""
import pytest

from file_types import file_type_of


@pytest.mark.parametrize("name, expected", [
    ("Hello.java", "java"),
    ("main.py", "py"),
    ("prog.c", "c"),
    ("engine.CPP", "cpp"),
    ("lib.c++", "c++"),
    ("app.tsx", "tsx"),
    ("query.sql", "sql"),
    ("deploy.sh", "sh"),
    (r"C:\fakepath\Main.kt", "kt"),
    ("src/server.go", "go"),
])
def test_programming_files_get_their_extension(name, expected):
    assert file_type_of(name) == expected


@pytest.mark.parametrize("name", [
    "notes.md", "readme.txt", "report.pdf", "letter.docx", "data.csv", "app.log",
    "Makefile", ".bashrc", "no extension", "photo.png", "", "java", "archive.tar.gz",
])
def test_other_files_get_no_type(name):
    assert file_type_of(name) == ""


def test_non_strings_get_no_type():
    assert file_type_of(None) == ""
    assert file_type_of(42) == ""
    assert file_type_of(["a.py"]) == ""
