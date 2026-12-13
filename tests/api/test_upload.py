"""Creating a room from an uploaded file: `join` with create + text."""
import json
import os

from wsclient import visible


def read_doc(server, doc_id):
    with open(os.path.join(server.data_dir, f"{doc_id}.json"), encoding="utf-8") as f:
        return json.load(f)


async def upload(client, doc_id, text, title="notes.md"):
    await client.send(type="join", docId=doc_id, siteId=0, create=True, text=text, title=title)
    return await client.recv(2.0)


async def test_upload_creates_room_with_the_file_text(server):
    c = await server.client()
    joined = await upload(c, "up-1", "# Hello\nworld\n")
    assert joined["type"] == "joined"
    assert visible(joined["snapshot"]) == "# Hello\nworld\n"
    assert joined["title"] == "notes.md"
    on_disk = read_doc(server, "up-1")
    assert "".join(ch["value"] for ch in on_disk["characters"]) == "# Hello\nworld\n"


async def test_others_see_and_can_edit_an_uploaded_document(server):
    a = await server.client()
    joined = await upload(a, "up-2", "ab")
    last = joined["snapshot"]["characters"][-1]["id"]
    b = await server.client()
    assert visible((await b.join("up-2", create=False))["snapshot"]) == "ab"
    await b.insert("up-2", 2000, joined["clock"] + 1, (last["siteId"], last["clock"]), "c")
    await a.recv_type("op")
    assert visible(await a.snapshot("up-2")) == "abc"


async def test_astral_characters_are_split_like_the_browser_engine(server):
    c = await server.client()
    joined = await upload(c, "up-3", "a\U0001F600b")
    # The browser engine stores one node per UTF-16 code unit: a, high, low, b.
    assert len(joined["snapshot"]["characters"]) == 4
    # Joined back together (as a browser string does), the pair is the emoji again.
    text = visible(joined["snapshot"]).encode("utf-16-le", "surrogatepass").decode("utf-16-le")
    assert text == "a\U0001F600b"


async def test_upload_into_an_existing_room_is_refused(server):
    owner = await server.client()
    await owner.join("taken")
    c = await server.client()
    reply = await upload(c, "taken", "overwrite?")
    assert reply["type"] == "error" and reply["code"] == "room_exists"
    assert visible(await owner.snapshot("taken")) == ""


async def test_too_large_upload_is_refused_and_writes_nothing(server):
    c = await server.client()
    reply = await upload(c, "up-big", "x" * 50_001)
    assert reply["code"] == "upload_too_large"
    assert not os.path.exists(os.path.join(server.data_dir, "up-big.json"))


async def test_binary_or_non_text_upload_is_refused(server):
    c = await server.client()
    assert (await upload(c, "up-bin", "PK\x00\x03"))["code"] == "invalid_upload"
    assert (await upload(c, "up-num", 42))["code"] == "invalid_upload"


async def test_title_is_cleaned_and_capped(server):
    c = await server.client()
    joined = await upload(c, "up-title", "x", title="  bad\x07name\n" + "y" * 300)
    assert joined["title"].startswith("badname") and len(joined["title"]) == 120


async def test_server_marks_an_uploaded_file_with_its_type(server):
    c = await server.client()
    await c.send(type="join", docId="up-java", siteId=0, create=True,
                 text="class Hello {}\n", title="Hello.java", fileName="Hello.java")
    joined = await c.recv(2.0)
    assert joined["snapshot"]["fileType"] == "java"
    assert read_doc(server, "up-java")["fileType"] == "java"
    # Everyone who joins later is told the type too
    b = await server.client()
    assert (await b.join("up-java", create=False))["snapshot"]["fileType"] == "java"


async def test_the_file_type_survives_a_server_restart(server):
    c = await server.client()
    await upload(c, "up-restart", "print(1)\n", title="main.py")
    await server.restart()
    c2 = await server.client()
    assert (await c2.join("up-restart", create=False))["snapshot"]["fileType"] == "py"


async def test_every_accepted_kind_of_file_keeps_its_type(server):
    c = await server.client()
    for doc_id, name in [("up-md", "notes.md"), ("up-pdf", "4TH EXP CHEAT.pdf"),
                         ("up-docx", "Letter.docx"), ("up-csv", "data.csv")]:
        joined = await upload(c, doc_id, "text\n", title=name)
        assert joined["snapshot"]["fileType"] == name.rsplit(".", 1)[1].lower()


async def test_a_client_cannot_choose_the_type(server):
    c = await server.client()
    # Only the file name's extension counts, not a fileType the client sends
    await c.send(type="join", docId="up-claim", siteId=0, create=True,
                 text="hi", title="notes", fileName="notes", fileType="java")
    assert "fileType" not in (await c.recv(2.0))["snapshot"]


async def test_the_server_refuses_formats_it_cannot_import(server):
    c = await server.client()
    for name in ["photo.png", "old.doc", "sheet.xlsx", "app.exe"]:
        await c.send(type="join", docId="up-refused", siteId=0, create=True,
                     text="looks like text", title=name, fileName=name)
        reply = await c.recv(2.0)
        assert reply["type"] == "error" and reply["code"] == "unsupported_file", name
    assert not os.path.exists(os.path.join(server.data_dir, "up-refused.json"))


async def test_the_file_name_decides_even_if_the_title_differs(server):
    c = await server.client()
    await c.send(type="join", docId="up-name", siteId=0, create=True,
                 text="x = 1\n", title="My script", fileName="script.py")
    assert (await c.recv(2.0))["snapshot"]["fileType"] == "py"


async def test_rooms_created_without_an_upload_have_no_type(server):
    c = await server.client()
    joined = await c.join("plain-room")
    assert "fileType" not in joined["snapshot"]


async def file_type(client, doc_id, file_name):
    await client.send(type="file_type", docId=doc_id, fileName=file_name)
    reply = await client.recv_type("file_type")
    assert reply["docId"] == doc_id
    return reply["fileType"]


async def test_server_checks_the_extension_of_a_documents_name(server):
    # A document that was never uploaded (e.g. the "main.cpp" starter doc)
    c = await server.client()
    await c.join("main-cpp")
    assert await file_type(c, "main-cpp", "main.cpp") == "cpp"
    assert await file_type(c, "main-cpp", "Solver.JAVA") == "java"
    assert await file_type(c, "main-cpp", "notes.md") == "md"
    assert await file_type(c, "main-cpp", "Report.pdf") == "pdf"
    # Asked again after a rename to a name without an accepted extension
    assert await file_type(c, "main-cpp", "Architecture Specs") == ""
    assert await file_type(c, "main-cpp", "Release v2.0") == ""
    assert await file_type(c, "main-cpp", "photo.png") == ""
    assert await file_type(c, "main-cpp", 42) == ""
    # Only answered from the name; nothing is stored with the room
    assert "fileType" not in await c.snapshot("main-cpp")


async def test_an_uploaded_files_type_wins_over_its_name(server):
    c = await server.client()
    await c.send(type="join", docId="up-renamed", siteId=0, create=True,
                 text="class Hello {}\n", title="Hello.java", fileName="Hello.java")
    await c.recv(2.0)
    assert await file_type(c, "up-renamed", "Greeting.py") == "java"
    assert await file_type(c, "up-renamed", "notes") == "java"


async def test_file_type_is_only_answered_for_the_joined_room(server):
    c = await server.client()
    await c.join("room-a")
    await c.send(type="file_type", docId="room-b", fileName="x.py")
    await c.send(type="file_type", docId="room-a", fileName="x.go")
    reply = await c.recv_type("file_type")
    assert (reply["docId"], reply["fileType"]) == ("room-a", "go")
