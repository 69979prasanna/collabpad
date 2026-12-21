// End-to-end: real browsers, real app, real server. Each test uses its own room
// and each simulated user its own browser context (separate tab storage).
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import mammoth from 'mammoth';
import { fileURLToPath } from 'node:url';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const WS_URL = `ws://127.0.0.1:${process.env.E2E_WS_PORT || '8181'}`;

// Create a room on the server, as the app's "new document" button would.
// A plain join of an unknown room is refused (#44), so tests create theirs first.
function createRoom(roomId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'join', docId: roomId, siteId: 0, create: true }));
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      ws.close();
      if (msg.type === 'joined') resolve(roomId);
      else reject(new Error(`could not create room ${roomId}: ${event.data}`));
    };
    ws.onerror = () => reject(new Error(`could not reach ${WS_URL}`));
  });
}

const room = (testInfo) => createRoom(`e2e-${testInfo.testId.slice(0, 10)}-${Date.now() % 100000}`);

// Create a room holding several documents, as the home screen's New room does.
// `docs` is [[docId, title], ...]; the first is made with the room.
function createRealRoom(roomId, name, docs) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    const [[firstId, firstTitle], ...more] = docs;
    let waiting = more.length;
    ws.onopen = () =>
      ws.send(JSON.stringify({ type: 'room_create', roomId, name, docId: firstId, title: firstTitle }));
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'error') {
        ws.close();
        reject(new Error(`could not create room ${roomId}: ${event.data}`));
      } else if (msg.type === 'room' && msg.room.documents.length === 1) {
        for (const [docId, title] of more) ws.send(JSON.stringify({ type: 'room_add_doc', roomId, docId, title }));
        if (waiting === 0) {
          ws.close();
          resolve(roomId);
        }
      } else if (msg.type === 'doc_added' && --waiting === 0) {
        ws.close();
        resolve(roomId);
      }
    };
    ws.onerror = () => reject(new Error(`could not reach ${WS_URL}`));
  });
}

// New room from the home screen: name it in the dialog, keep or set its id.
async function newRoomFromHome(page, name, roomId = null) {
  await page.getByRole('button', { name: 'New room' }).click();
  const dialog = page.getByRole('dialog', { name: 'New room' });
  await dialog.getByLabel('Room name').fill(name);
  if (roomId) await dialog.getByLabel('Room ID').fill(roomId);
  const id = await dialog.getByLabel('Room ID').inputValue();
  await dialog.getByRole('button', { name: 'Create' }).click();
  return id;
}

// `where` is a room id, or a whole query string such as "?room=r&doc=d"
async function openUser(browser, where) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(where.startsWith('?') ? `/${where}` : `/?room=${where}`);
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
  // Wait until the server has assigned this tab its site id (>= 1000).
  await expect(page.locator('.collab-site').first()).toHaveText(/Site ID: #1\d{3,}/);
  return { context, page, editor: page.getByLabel('Code and text collaborative editor') };
}

async function siteIdOf(page) {
  const text = await page.locator('.collab-site').first().textContent();
  return Number(text.replace(/\D/g, ''));
}

async function placeCaret(editor, index) {
  await editor.click();
  await editor.evaluate((el, i) => el.setSelectionRange(i, i), index);
}

test('app loads and connects to the server', async ({ page }, testInfo) => {
  await page.goto(`/?room=${await room(testInfo)}`);
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
  await expect(page.getByLabel('Code and text collaborative editor')).toHaveValue('');
});

test('two users see each other type, including edits in the middle', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);

  await ann.editor.click();
  await ann.page.keyboard.type('ac');
  await expect(bob.editor).toHaveValue('ac');

  // Regression: inserting in the middle used to go to the end in the JS engine.
  await placeCaret(bob.editor, 1);
  await bob.page.keyboard.type('b');
  await expect(ann.editor).toHaveValue('abc');
  await expect(bob.editor).toHaveValue('abc');

  // Follow-up edit from Ann after the middle insert must land correctly too.
  await placeCaret(ann.editor, 3);
  await ann.page.keyboard.type('d');
  await expect(bob.editor).toHaveValue('abcd');

  await ann.context.close();
  await bob.context.close();
});

test('deletions sync between users', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);

  await ann.editor.click();
  await ann.page.keyboard.type('hello!');
  await expect(bob.editor).toHaveValue('hello!');
  await ann.page.keyboard.press('Backspace');
  await expect(bob.editor).toHaveValue('hello');

  await ann.context.close();
  await bob.context.close();
});

test('each tab gets its own server-assigned site id', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);
  expect(await siteIdOf(ann.page)).not.toBe(await siteIdOf(bob.page));
  await ann.context.close();
  await bob.context.close();
});

test('collaborators appear and disappear', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);
  const bobSite = await siteIdOf(bob.page);

  const bobInAnnsList = ann.page.locator('.collaborator-card', { hasText: `Site ID: #${bobSite}` });
  await expect(bobInAnnsList).toBeVisible();
  await bob.context.close();
  await expect(bobInAnnsList).toHaveCount(0);

  await ann.context.close();
});

test('document is restored from the server after reload', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  await ann.editor.click();
  await ann.page.keyboard.type('persist me');
  await ann.page.waitForTimeout(300); // let the last ops reach the server

  await ann.page.reload();
  await expect(ann.page.getByLabel('Status: Connected')).toBeVisible();
  await expect(ann.page.getByLabel('Code and text collaborative editor')).toHaveValue('persist me');
  await ann.context.close();
});

test('edits typed while offline stay on screen after reconnecting', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const bob = await openUser(browser, id);

  // Ann's WebSocket goes through a route we can cut: while `offline`, every
  // new connection is closed at once, so the app keeps retrying.
  const context = await browser.newContext();
  const page = await context.newPage();
  let offline = false;
  let live = null;
  await page.routeWebSocket(/127\.0\.0\.1:\d+/, (ws) => {
    if (offline) {
      ws.close();
      return;
    }
    live = { page: ws, server: ws.connectToServer() };
  });
  await page.goto(`/?room=${id}`);
  const editor = page.getByLabel('Code and text collaborative editor');
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
  await editor.click();
  await page.keyboard.type('online.');
  await expect(bob.editor).toHaveValue('online.');

  offline = true;
  live.server.close();
  live.page.close();
  await expect(page.getByLabel('Status: Disconnected')).toBeVisible();
  await page.keyboard.type(' offline!');
  await expect(editor).toHaveValue('online. offline!');

  offline = false;
  await expect(page.getByLabel('Status: Connected')).toBeVisible({ timeout: 20_000 });
  // The join snapshot must not wipe Ann's own queued edits from her screen.
  await expect(editor).toHaveValue('online. offline!');
  await expect(bob.editor).toHaveValue('online. offline!');

  await context.close();
  await bob.context.close();
});

test('joining an unknown room says it was not found, and Back returns to the room', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  await ann.editor.click();
  await ann.page.keyboard.type('still here');

  await ann.page.getByRole('button', { name: 'Join another room' }).click();
  await ann.page.getByLabel('Enter Room ID to join').fill('no-such-room');
  await ann.page.getByRole('button', { name: 'Join', exact: true }).click();

  await expect(ann.page.getByRole('alert')).toContainText('Room "no-such-room" was not found');
  await ann.page.goBack();
  await expect(ann.page).toHaveURL(new RegExp(`room=${id}$`));
  await expect(ann.editor).toHaveValue('still here');
  await ann.context.close();
});

test('an invalid room id is rejected before anything is sent', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  await ann.page.getByRole('button', { name: 'Join another room' }).click();
  await ann.page.getByLabel('Enter Room ID to join').fill('has space');
  await ann.page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(ann.page.getByRole('alert')).toContainText('not a valid room id');
  await expect(ann.page).toHaveURL(new RegExp(`room=${id}$`));
  await ann.context.close();
});

test('a shared link to an unknown room says so and leads home', async ({ page }) => {
  await page.goto('/?room=typo-room-404');
  await expect(page.getByRole('alert')).toContainText('Room "typo-room-404" was not found');
  await page.getByRole('button', { name: 'Back to your rooms' }).click();
  await expect(page.getByRole('heading', { name: 'Your rooms' })).toBeVisible();
});

test('a new document can be created and then joined by another user', async ({ browser }) => {
  const ann = await openUser(browser, await createRoom(`e2e-home-${Date.now() % 100000}`));
  await ann.page.getByRole('button', { name: 'Add document' }).click();
  await ann.page.getByRole('menuitem', { name: /New document/ }).click();
  await expect(ann.page).toHaveURL(/doc=doc-[0-9a-f]{12}$/);
  const newId = new URL(ann.page.url()).searchParams.get('doc');
  await expect(ann.page.locator(`[data-doc-id="${newId}"]`).first()).toBeVisible();
  await ann.editor.click();
  await ann.page.keyboard.type('fresh');

  const bob = await openUser(browser, new URL(ann.page.url()).search);
  await expect(bob.editor).toHaveValue('fresh');
  await ann.context.close();
  await bob.context.close();
});

async function uploadFile(page, files) {
  await page.getByRole('button', { name: 'Add document' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: /Upload a file/ }).click();
  await (await chooser).setFiles(files);
}

test('the + menu offers a new document or an upload', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await ann.page.getByRole('button', { name: 'Add document' }).click();
  await expect(ann.page.getByRole('menuitem')).toHaveText([/New document/, /Upload a file/]);
  await ann.page.keyboard.press('Escape');
  await expect(ann.page.getByRole('menu')).toHaveCount(0);
  await ann.context.close();
});

test('uploading a code file creates a shared document with its text', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await uploadFile(ann.page, {
    name: 'hello.py',
    mimeType: 'text/x-python',
    buffer: Buffer.from('def hi():\r\n    return "hi"\r\n'), // Windows line endings
  });
  await expect(ann.page).toHaveURL(/doc=doc-[0-9a-f]{12}$/);
  await expect(ann.editor).toHaveValue('def hi():\n    return "hi"\n');
  await expect(ann.page.locator('.doc-item', { hasText: 'hello.py' }).first()).toBeVisible();

  // A collaborator joining by link sees the same text and edits merge normally.
  const bob = await openUser(browser, new URL(ann.page.url()).search);
  await expect(bob.editor).toHaveValue('def hi():\n    return "hi"\n');
  await bob.editor.click();
  await bob.editor.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await bob.page.keyboard.type('# end');
  await expect(ann.editor).toHaveValue('def hi():\n    return "hi"\n# end');
  await ann.context.close();
  await bob.context.close();
});

test('uploading a Markdown file keeps its text', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await uploadFile(ann.page, { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Title\n\n- item\n') });
  await expect(ann.editor).toHaveValue('# Title\n\n- item\n');
  await ann.context.close();
});

test('uploading a PDF imports its text', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await uploadFile(ann.page, path.join(FIXTURES, 'hello.pdf'));
  await expect(ann.editor).toHaveValue(/Hello from a PDF\s+Second line/);
  await expect(ann.page.locator('.doc-item', { hasText: 'hello.pdf' }).first()).toBeVisible();
  await ann.context.close();
});

test('uploading a Word document imports its text', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await uploadFile(ann.page, path.join(FIXTURES, 'hello.docx'));
  await expect(ann.editor).toHaveValue(/Hello from Word\s+Second paragraph/);
  await ann.context.close();
});

test('an image upload is refused with a message and nothing changes', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  await uploadFile(ann.page, { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) });
  await expect(ann.page.getByRole('alert')).toContainText("can't be imported");
  await expect(ann.page).toHaveURL(new RegExp(`room=${id}$`));
  await ann.context.close();
});

// ------------------------------------------------------------ Editing tools

test('undo removes only my own edits, for everyone, and redo brings them back', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);

  await ann.editor.click();
  await ann.page.keyboard.type('mine ');
  await expect(bob.editor).toHaveValue('mine ');
  await placeCaret(bob.editor, 5);
  await bob.page.keyboard.type('theirs');
  await expect(ann.editor).toHaveValue('mine theirs');

  await ann.editor.focus();
  await ann.page.keyboard.press('Control+z');
  await expect(ann.editor).toHaveValue('theirs');
  await expect(bob.editor).toHaveValue('theirs');

  await ann.page.keyboard.press('Control+y');
  await expect(ann.editor).toHaveValue('mine theirs');
  await expect(bob.editor).toHaveValue('mine theirs');

  await ann.context.close();
  await bob.context.close();
});

test('toolbar formatting edits the text and syncs to other users', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);

  await ann.editor.click();
  await ann.page.keyboard.type('Title\nhello world');
  await ann.editor.evaluate((el) => el.setSelectionRange(12, 17));
  await ann.page.getByRole('button', { name: 'Bold' }).click();
  await expect(ann.editor).toHaveValue('Title\nhello **world**');

  await ann.page.getByRole('button', { name: 'Bulleted list' }).click();
  await expect(ann.editor).toHaveValue('Title\n- hello **world**');

  await placeCaret(ann.editor, 2);
  await ann.page.getByRole('button', { name: 'Paragraph style' }).click();
  await ann.page.getByRole('menuitemradio', { name: 'Heading 1' }).click();
  await expect(ann.editor).toHaveValue('# Title\n- hello **world**');
  await expect(bob.editor).toHaveValue('# Title\n- hello **world**');

  // The toolbar's Undo reverts the last command only
  await ann.page.getByRole('button', { name: 'Undo' }).click();
  await expect(bob.editor).toHaveValue('Title\n- hello **world**');

  await ann.context.close();
  await bob.context.close();
});

test('find and replace changes every match for everyone in one undo step', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);

  await ann.editor.click();
  await ann.page.keyboard.type('cat dog Cat');
  await expect(bob.editor).toHaveValue('cat dog Cat');

  await ann.page.keyboard.press('Control+h');
  await ann.page.getByLabel('Find in document').fill('cat');
  await expect(ann.page.locator('.findbar-count')).toHaveText('1 of 2');
  await ann.page.getByLabel('Match case').click();
  await expect(ann.page.locator('.findbar-count')).toHaveText('1 of 1');
  await ann.page.getByLabel('Match case').click();
  await ann.page.getByLabel('Replace with').fill('bird');
  await ann.page.getByRole('button', { name: 'Replace all' }).click();
  await expect(bob.editor).toHaveValue('bird dog bird');
  await expect(ann.page.locator('.findbar-count')).toHaveText('No results');

  await ann.page.getByRole('button', { name: 'Undo' }).click();
  await expect(bob.editor).toHaveValue('cat dog Cat');

  await ann.context.close();
  await bob.context.close();
});

test('the Markdown preview renders the document beside the editor', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await ann.editor.click();
  await ann.page.keyboard.type('# Hello\n\n- one\n- **two**');

  await ann.page.getByRole('button', { name: 'Markdown preview' }).click();
  await ann.page.getByRole('menuitemradio', { name: 'Editor and preview' }).click();
  const preview = ann.page.getByRole('region', { name: 'Markdown preview' });
  await expect(preview.getByRole('heading', { level: 1 })).toHaveText('Hello');
  await expect(preview.getByRole('listitem')).toHaveText(['one', 'two']);
  await expect(preview.locator('strong')).toHaveText('two');
  await expect(ann.editor).toBeVisible();

  await ann.context.close();
});

test('dictated phrases are typed at the caret and sync (fake speech service)', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const context = await browser.newContext();
  // Stand-in for the browser's speech service: no microphone in CI
  await context.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() {
        window.__speech = this;
      }
      stop() {
        this.onend && this.onend();
      }
      abort() {
        this.stop();
      }
    };
    window.__say = (text, isFinal) => {
      const result = [{ transcript: text }];
      result.isFinal = isFinal;
      window.__speech.onresult({ resultIndex: 0, results: [result] });
    };
  });
  const page = await context.newPage();
  await page.goto(`/?room=${id}`);
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
  const bob = await openUser(browser, id);
  const editor = page.getByLabel('Code and text collaborative editor');

  await editor.click();
  await page.keyboard.type('Note:');
  await page.getByRole('button', { name: /^Dictate/ }).click();
  await expect(page.getByText('Listening…')).toBeVisible();

  await page.evaluate(() => window.__say('hello wor', false));
  await expect(page.locator('.dictation-interim')).toHaveText('hello wor');
  await expect(editor).toHaveValue('Note:');

  await page.evaluate(() => window.__say('hello world', true));
  await expect(editor).toHaveValue('Note: hello world');
  await expect(bob.editor).toHaveValue('Note: hello world');

  await page.getByRole('button', { name: 'Stop dictating' }).click();
  await expect(page.getByText('Listening…')).toBeHidden();

  await context.close();
  await bob.context.close();
});

test('spell check and view settings are remembered after reload', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await expect(ann.editor).toHaveAttribute('spellcheck', 'false');
  await ann.page.getByRole('button', { name: 'Check spelling' }).click();
  await ann.page.getByLabel('Font, changes only your view').selectOption('serif');
  await ann.page.reload();
  await expect(ann.page.getByLabel('Status: Connected')).toBeVisible();
  await expect(ann.editor).toHaveAttribute('spellcheck', 'true');
  await expect(ann.page.getByLabel('Font, changes only your view')).toHaveValue('serif');
  await ann.context.close();
});

test('an uploaded Java file downloads as Word, plain text or .java', async ({ browser }, testInfo) => {
  const source = 'public class Hello {\n\tpublic static void main(String[] args) {\n\t\tSystem.out.println("hi");\n\t}\n}\n';
  const ann = await openUser(browser, await room(testInfo));
  await uploadFile(ann.page, { name: 'Hello.java', mimeType: 'text/x-java', buffer: Buffer.from(source) });
  await expect(ann.editor).toHaveValue(source);

  const download = async (label) => {
    await ann.page.getByRole('button', { name: 'Download' }).click();
    const [file] = await Promise.all([
      ann.page.waitForEvent('download'),
      ann.page.getByRole('menuitem', { name: label }).click(),
    ]);
    return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
  };

  const java = await download(/Original format \(\.java\)/);
  expect(java.name).toBe('Hello.java');
  expect(java.bytes.toString('utf-8')).toBe(source);

  const txt = await download(/Plain text/);
  expect(txt.name).toBe('Hello.txt');
  expect(txt.bytes.toString('utf-8')).toBe(source);

  const docx = await download(/Word document/);
  expect(docx.name).toBe('Hello.docx');
  const { value } = await mammoth.extractRawText({ buffer: docx.bytes });
  expect(value).toContain('System.out.println("hi");');

  // Renaming away the extension keeps the original format on offer
  const title = ann.page.getByLabel('Document title (large)');
  await title.fill('Greeting');
  await title.press('Enter');
  const renamed = await download(/Original format \(\.java\)/);
  expect(renamed.name).toBe('Greeting.java');

  // The type comes from the server, so someone joining later gets it too
  const bob = await openUser(browser, new URL(ann.page.url()).search);
  await bob.page.getByRole('button', { name: 'Download' }).click();
  await expect(bob.page.getByRole('menuitem', { name: /Original format \(\.java\)/ })).toBeVisible();

  await ann.context.close();
  await bob.context.close();
});

test('an uploaded Markdown file downloads as .md in its original format', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await uploadFile(ann.page, { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\n') });
  await expect(ann.editor).toHaveValue('# Notes\n');
  await ann.page.getByRole('button', { name: 'Download' }).click();
  await expect(ann.page.getByRole('menuitem')).toHaveText([/Word document/, /Plain text/, /Original format \(\.md\)/]);
  const [file] = await Promise.all([
    ann.page.waitForEvent('download'),
    ann.page.getByRole('menuitem', { name: /Original format/ }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('notes.md');
  expect(readFileSync(await file.path(), 'utf-8')).toBe('# Notes\n');
  await ann.context.close();
});

test('an uploaded PDF downloads as a PDF in its original format', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await uploadFile(ann.page, path.join(FIXTURES, 'hello.pdf'));
  await expect(ann.editor).toHaveValue(/Hello from a PDF\s+Second line/);
  await ann.page.getByRole('button', { name: 'Download' }).click();
  await expect(ann.page.getByRole('menuitem')).toHaveText([/Word document/, /Plain text/, /Original format \(\.pdf\)/]);
  const [file] = await Promise.all([
    ann.page.waitForEvent('download'),
    ann.page.getByRole('menuitem', { name: /Original format/ }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('hello.pdf');
  const bytes = readFileSync(await file.path());
  expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  expect(bytes.toString('latin1')).toContain('(Hello from a PDF');
  await ann.context.close();
});

test('a document created in the app downloads as Word or plain text only', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await ann.editor.click();
  await ann.page.keyboard.type('# Notes');
  await ann.page.getByRole('button', { name: 'Download' }).click();
  await expect(ann.page.getByRole('menuitem')).toHaveText([/Word document/, /Plain text/]);
  await ann.context.close();
});

test('the server checks the document name: main.py offers .py until renamed to prose', async ({ browser }, testInfo) => {
  const ann = await openUser(browser, await room(testInfo));
  await ann.editor.click();
  await ann.page.keyboard.type('print("hi")');
  const title = ann.page.getByLabel('Document title (large)');
  await title.fill('main.py');
  await title.press('Enter');

  await ann.page.getByRole('button', { name: 'Download' }).click();
  await expect(ann.page.getByRole('menuitem')).toHaveText([/Word document/, /Plain text/, /Original format \(\.py\)/]);
  const [file] = await Promise.all([
    ann.page.waitForEvent('download'),
    ann.page.getByRole('menuitem', { name: /Original format \(\.py\)/ }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('main.py');
  expect(readFileSync(await file.path(), 'utf-8')).toBe('print("hi")');

  // Renamed to a non-code name, the server no longer offers an original format
  await title.fill('Meeting notes');
  await title.press('Enter');
  await ann.page.getByRole('button', { name: 'Download' }).click();
  await expect(ann.page.getByRole('menuitem')).toHaveText([/Word document/, /Plain text/]);
  await ann.context.close();
});

test('the home screen shows who is editing and opens a room in the editor', async ({ browser }, testInfo) => {
  const id = `e2e-launch-${testInfo.testId.slice(0, 6)}-${Date.now() % 100000}`;
  await createRealRoom(id, 'Launch plan', [[`${id}-agenda`, 'Agenda']]);
  const ann = await openUser(browser, id);
  const annName = `Engineer-${await siteIdOf(ann.page)}`;
  const bob = await openUser(browser, id);

  // Bob goes home: he leaves the room, Ann is still in it
  await bob.page.getByRole('button', { name: 'Home' }).first().click();
  await expect(bob.page).toHaveURL(/\/$/);
  await expect(bob.page.getByRole('heading', { name: 'Your rooms' })).toBeVisible();
  const card = bob.page.getByRole('button', { name: 'Open Launch plan' });
  await expect(card).toContainText('1 editing');
  await expect(card).toContainText(`${annName} in Agenda`);
  await expect(card).toContainText('1 document');
  const activity = bob.page.getByRole('region', { name: 'Recent activity' });
  await expect(activity).toContainText(`${annName} is editing Agenda in Launch plan`);
  await expect(bob.page.getByRole('region', { name: 'Your account' })).toBeVisible();

  // Clicking the room opens the editor on it; Back returns home
  await card.click();
  await expect(bob.page).toHaveURL(new RegExp(`\\?room=${id}$`));
  await expect(bob.page.getByLabel('Status: Connected')).toBeVisible();
  await bob.page.goBack();
  await expect(bob.page.getByRole('heading', { name: 'Your rooms' })).toBeVisible();

  await ann.context.close();
  await bob.context.close();
});

test('a room made in one tab stays listed when another open tab changes the list', async ({ browser }, testInfo) => {
  const id = `e2e-tabs-${testInfo.testId.slice(0, 6)}-${Date.now() % 100000}`;
  await createRealRoom(id, 'Tab one room', [[`${id}-doc`, 'Notes']]);
  const context = await browser.newContext(); // one browser: tabs share the room list
  const first = await context.newPage();
  await first.goto(`/?room=${id}`);
  await expect(first.getByLabel('Status: Connected')).toBeVisible();

  // A second tab creates a room from the home screen
  const second = await context.newPage();
  await second.goto('/');
  const newId = await newRoomFromHome(second, 'Made in tab two');
  await expect(second).toHaveURL(new RegExp(`\\?room=${newId}$`));
  await expect(second.getByText('This room has no documents yet')).toBeVisible();

  // The first tab, opened before that room existed, renames its own room
  const name = first.getByLabel('Room name');
  await name.fill('Renamed in tab one');
  await name.press('Enter');
  await expect(first.locator('.breadcrumb-room')).toHaveText('Renamed in tab one');

  await expect
    .poll(async () => first.evaluate(() => JSON.parse(localStorage.getItem('collabpad_rooms'))))
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, name: 'Renamed in tab one' }),
        expect.objectContaining({ id: newId, name: 'Made in tab two' }),
      ])
    );
  await context.close();
});

test('New room asks for a name and id, and opens an empty room', async ({ page }, testInfo) => {
  await page.goto('/');
  // Home has no upload: files go into a room
  await expect(page.getByRole('button', { name: /Upload/ })).toHaveCount(0);

  // Cancel leaves everything as it was
  await page.getByRole('button', { name: 'New room' }).click();
  await page.getByRole('dialog', { name: 'New room' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  // A taken id is refused in the dialog; nothing opens
  const taken = `e2e-taken-${testInfo.testId.slice(0, 6)}-${Date.now() % 100000}`;
  await createRealRoom(taken, 'Someone else', [[`${taken}-doc`, 'Theirs']]);
  await newRoomFromHome(page, 'Mine', taken);
  const dialog = page.getByRole('dialog', { name: 'New room' });
  await expect(dialog.getByRole('alert')).toContainText(`"${taken}" is already taken`);
  await expect(page).toHaveURL(/\/$/);

  // A free id makes the room and opens it with no documents
  const id = `e2e-new-${testInfo.testId.slice(0, 6)}-${Date.now() % 100000}`;
  await dialog.getByLabel('Room ID').fill(id);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(new RegExp(`\\?room=${id}$`));
  await expect(page.getByLabel('Room name')).toHaveValue('Mine');
  await expect(page.getByText('This room has no documents yet')).toBeVisible();
  await expect(page.locator('.doc-item')).toHaveCount(0);
  // Its sidebar says so too, offers to add one, and has nothing to search (#76)
  const sidebar = page.getByRole('complementary', { name: 'Room documents' });
  await expect(sidebar).toContainText('No documents yet');
  await expect(sidebar).toContainText('No documents in this room yet.');
  await expect(sidebar.getByRole('button', { name: 'New document' })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Upload a file' })).toBeVisible();
  await expect(page.getByLabel('Search documents')).toHaveCount(0);

  // Uploading a file there makes it the room's first document
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('main').getByRole('button', { name: 'Upload a file' }).click();
  await (await chooser).setFiles({ name: 'todo.md', mimeType: 'text/markdown', buffer: Buffer.from('- ship\n') });
  await expect(page.getByLabel('Code and text collaborative editor')).toHaveValue('- ship\n');
  await expect(page.locator('.doc-item-title')).toHaveText(['todo.md']);
  await expect(page.getByLabel('Search documents')).toBeVisible();
});

test('a room holds several documents that everyone in it sees', async ({ browser }) => {
  const ann = await (async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('/');
    await newRoomFromHome(page, 'Launch');
    await page.getByRole('main').getByRole('button', { name: 'New document' }).click();
    await expect(page.getByLabel('Status: Connected')).toBeVisible();
    return { context, page, editor: page.getByLabel('Code and text collaborative editor') };
  })();
  const docs = (page) => page.getByRole('complementary', { name: 'Room documents' }).locator('.doc-item-title');

  // Ann adds a second document and names it
  await ann.page.getByRole('button', { name: 'Add document' }).click();
  await ann.page.getByRole('menuitem', { name: /New document/ }).click();
  await expect(docs(ann.page)).toHaveText(['Untitled', 'Untitled']);
  const title = ann.page.getByLabel('Document title (large)');
  await title.fill('Plan');
  await title.press('Enter');
  await expect(docs(ann.page)).toHaveText(['Untitled', 'Plan']);

  // Bob opens the room's invite link (no document named): he sees both documents
  const roomId = new URL(ann.page.url()).searchParams.get('room');
  const bob = await openUser(browser, roomId);
  await expect(bob.page.getByLabel('Room name')).toHaveValue('Launch');
  await expect(docs(bob.page)).toHaveText(['Untitled', 'Plan']);

  // A document Ann adds shows up for Bob straight away
  await ann.page.getByRole('button', { name: 'Add document' }).click();
  await ann.page.getByRole('menuitem', { name: /New document/ }).click();
  await expect(docs(bob.page)).toHaveText(['Untitled', 'Plan', 'Untitled']);

  // Both edit "Plan" together
  await ann.page.locator('.doc-item-row', { hasText: 'Plan' }).click();
  await bob.page.locator('.doc-item-row', { hasText: 'Plan' }).click();
  await expect(bob.page.getByLabel('Document title (large)')).toHaveValue('Plan');
  await bob.editor.click();
  await bob.page.keyboard.type('ship it');
  await expect(ann.editor).toHaveValue('ship it');

  await ann.context.close();
  await bob.context.close();
});

test('the home sidebar lists all, shared, starred and trashed rooms', async ({ browser }, testInfo) => {
  const id = `e2e-side-${testInfo.testId.slice(0, 6)}-${Date.now() % 100000}`;
  await createRealRoom(id, 'Design review', [[`${id}-doc`, 'Notes']]);
  const ann = await openUser(browser, id); // someone editing in the room
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Rooms' });
  const table = page.getByRole('table', { name: 'Rooms' });
  const roomName = 'Design review';

  // Joining someone else's room by id makes it "shared with me"
  await page.getByLabel('Search rooms or paste a room id').fill(id);
  await page.getByRole('button', { name: 'Join by id' }).click();
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
  await page.getByRole('button', { name: 'Home' }).first().click();

  await nav.getByRole('button', { name: /Shared with me/ }).click();
  await expect(page).toHaveURL(/\?view=shared$/);
  await expect(table).toContainText(roomName);
  await expect(table).toContainText('1 editing');

  // Star it: it shows under Starred and in the sidebar's starred rooms
  await page.getByRole('button', { name: `Star ${roomName}` }).click();
  await nav.getByRole('button', { name: /Starred/ }).click();
  await expect(table).toContainText(roomName);
  await expect(page.getByRole('complementary', { name: 'Home navigation' })).toContainText(roomName);

  // Trash it: it leaves All rooms and shows in Trash; restoring brings it back
  await nav.getByRole('button', { name: /All rooms/ }).click();
  await page.getByRole('button', { name: `Move ${roomName} to trash` }).click();
  await expect(table).not.toContainText(roomName);
  await nav.getByRole('button', { name: /Trash/ }).click();
  await expect(table).toContainText(roomName);
  await page.getByRole('button', { name: `Restore ${roomName}` }).click();
  await expect(page.getByText('Trash is empty.')).toBeVisible();
  await nav.getByRole('button', { name: /All rooms/ }).click();
  await expect(table).toContainText(roomName);

  // Opening a room from a list goes to the editor; Back returns to the list
  await page.getByRole('button', { name: new RegExp(roomName) }).first().click();
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'All rooms' })).toBeVisible();

  await context.close();
  await ann.context.close();
});
