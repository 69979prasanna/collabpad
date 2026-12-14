"""
server_py/file_types.py
-----------------------
Which files CollabPad accepts, and the file type the server gives a document
so every client can offer "download in the original format".

The server decides this from a file name's extension. Accepted are:
  * PDF (.pdf) and Word (.docx) documents, whose text the browser extracts;
  * every text format: source code (.java, .py, .c, ...), prose (.txt, .md),
    data and config (.csv, .json, .yaml, .xml, .log, ...).
Refused are formats that are not text and can't be read as text: images,
audio, video, archives, executables, old Word (.doc), spreadsheets, slides
and fonts. Keep UNSUPPORTED_EXTENSIONS in step with BINARY_EXTENSIONS in
client/src/lib/fileImport.js.
"""
from __future__ import annotations

import re

UNSUPPORTED_EXTENSIONS = frozenset({
    # Images
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tif", "tiff", "heic", "avif",
    # Audio and video
    "mp3", "wav", "ogg", "flac", "mp4", "mov", "avi", "mkv", "webm",
    # Archives
    "zip", "rar", "7z", "gz", "tgz", "bz2", "xz", "tar",
    # Compiled code and binaries
    "exe", "dll", "so", "dylib", "bin", "class", "jar", "pyc", "o", "obj", "wasm",
    # Office formats other than .docx (old Word, spreadsheets, slides, ...)
    "doc", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "pages", "key", "numbers",
    # Databases, fonts and design files
    "sqlite", "db", "woff", "woff2", "ttf", "otf", "psd", "ai", "sketch", "fig",
})

# An extension starts with a letter, so "Release v2.0" has none
_EXTENSION = re.compile(r"\.([A-Za-z][A-Za-z0-9+_-]{0,11})$")


def extension_of(file_name: object) -> str:
    """The lower-case extension of `file_name`, or "" if it has none."""
    if not isinstance(file_name, str):
        return ""
    name = file_name.strip().rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    match = _EXTENSION.search(name)
    if not match or match.start() == 0:  # ".bashrc" is a hidden file, not a file type
        return ""
    return match.group(1).lower()


def is_unsupported(file_name: object) -> bool:
    """True if `file_name` has an extension CollabPad refuses to import."""
    return extension_of(file_name) in UNSUPPORTED_EXTENSIONS


def file_type_of(file_name: object) -> str:
    """The lower-case extension of `file_name` if CollabPad accepts that kind of
    file (so it can be downloaded in the same format), otherwise ""."""
    ext = extension_of(file_name)
    return "" if ext in UNSUPPORTED_EXTENSIONS else ext
