"""
server_py/file_types.py
-----------------------
Which uploads count as programming files. The server decides this from the
uploaded file's extension and stores it with the room as `fileType`, so every
client can offer "download in the original format" for exactly those rooms.
Prose and data-only formats (.txt, .md, .csv, .pdf, .docx, ...) are not
programming files and get no file type.
"""
from __future__ import annotations

import re

PROGRAMMING_EXTENSIONS = frozenset({
    # C family and systems languages
    "c", "h", "cc", "cpp", "cxx", "c++", "hh", "hpp", "hxx", "ino", "cs", "m", "mm",
    "rs", "go", "zig", "nim", "d", "v", "asm", "s",
    # JVM and .NET
    "java", "kt", "kts", "scala", "sc", "groovy", "gradle", "clj", "cljs", "fs", "fsx", "vb",
    # Scripting
    "py", "pyw", "pyi", "rb", "php", "pl", "pm", "lua", "r", "jl", "tcl", "awk",
    "sh", "bash", "zsh", "fish", "ps1", "psm1", "bat", "cmd",
    # Web
    "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte",
    "html", "htm", "css", "scss", "sass", "less",
    # Functional and others
    "hs", "lhs", "ml", "mli", "ex", "exs", "erl", "hrl", "elm", "dart", "swift",
    "f", "f90", "f95", "for", "pas", "pp", "adb", "ads", "cob", "cbl", "pro",
    "sol", "sql", "graphql", "gql", "proto",
    # Build and config written as code
    "cmake", "mk", "tf", "nix",
})

_EXTENSION = re.compile(r"\.([A-Za-z0-9+_-]{1,12})$")


def file_type_of(file_name: object) -> str:
    """The lower-case extension of `file_name` if it is a programming file,
    otherwise ""."""
    if not isinstance(file_name, str):
        return ""
    name = file_name.strip().rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    match = _EXTENSION.search(name)
    if not match or match.start() == 0:  # ".bashrc" is a hidden file, not a file type
        return ""
    ext = match.group(1).lower()
    return ext if ext in PROGRAMMING_EXTENSIONS else ""
