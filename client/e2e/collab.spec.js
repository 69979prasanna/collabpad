// End-to-end: real browsers, real app, real server. Each test uses its own room
// and each simulated user its own browser context (separate tab storage).
import { test, expect } from '@playwright/test';
import path from 'node:path';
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

async function openUser(browser, roomId) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`/?room=${roomId}`);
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

test('joining an unknown room shows an error and stays in the current room', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  await ann.editor.click();
  await ann.page.keyboard.type('still here');

  await ann.page.getByRole('button', { name: 'Join Existing Room' }).click();
  await ann.page.getByLabel('Enter Room ID to join').fill('no-such-room');
  await ann.page.getByRole('button', { name: 'Join', exact: true }).click();

  await expect(ann.page.getByRole('alert')).toContainText('Room "no-such-room" was not found');
  await expect(ann.page).toHaveURL(new RegExp(`room=${id}$`));
  await expect(ann.editor).toHaveValue('still here');
  await expect(ann.page.locator('[data-doc-id="no-such-room"]')).toHaveCount(0);
  await ann.context.close();
});

test('an invalid room id is rejected before anything is sent', async ({ browser }, testInfo) => {
  const id = await room(testInfo);
  const ann = await openUser(browser, id);
  await ann.page.getByRole('button', { name: 'Join Existing Room' }).click();
  await ann.page.getByLabel('Enter Room ID to join').fill('has space');
  await ann.page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(ann.page.getByRole('alert')).toContainText('not a valid room id');
  await expect(ann.page).toHaveURL(new RegExp(`room=${id}$`));
  await ann.context.close();
});

test('a shared link to an unknown room falls back with an error', async ({ page }) => {
  await page.goto('/?room=typo-room-404');
  await expect(page.getByRole('alert')).toContainText('Room "typo-room-404" was not found');
  await expect(page).toHaveURL(/room=demo$/);
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
});

test('a new document can be created and then joined by another user', async ({ browser }) => {
  const ann = await openUser(browser, await createRoom(`e2e-home-${Date.now() % 100000}`));
  await ann.page.getByRole('button', { name: 'Add document' }).click();
  await ann.page.getByRole('menuitem', { name: /New document/ }).click();
  await expect(ann.page).toHaveURL(/room=doc-[0-9a-f]{12}$/);
  const newId = new URL(ann.page.url()).searchParams.get('room');
  await expect(ann.page.locator(`[data-doc-id="${newId}"]`).first()).toBeVisible();
  await ann.editor.click();
  await ann.page.keyboard.type('fresh');

  const bob = await openUser(browser, newId);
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
  await expect(ann.page).toHaveURL(/room=doc-[0-9a-f]{12}$/);
  await expect(ann.editor).toHaveValue('def hi():\n    return "hi"\n');
  await expect(ann.page.locator('.doc-item', { hasText: 'hello.py' }).first()).toBeVisible();

  // A collaborator joining by link sees the same text and edits merge normally.
  const newId = new URL(ann.page.url()).searchParams.get('room');
  const bob = await openUser(browser, newId);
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
