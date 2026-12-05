// End-to-end: real browsers, real app, real server. Each test uses its own room
// and each simulated user its own browser context (separate tab storage).
import { test, expect } from '@playwright/test';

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
  await expect(ann.page.locator('.sidebar-item-tag', { hasText: '#no-such-room' })).toHaveCount(0);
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
  await ann.page.getByRole('button', { name: 'Create New Document' }).click();
  await expect(ann.page).toHaveURL(/room=doc-[0-9a-f]{12}$/);
  const newId = new URL(ann.page.url()).searchParams.get('room');
  await expect(ann.page.locator('.sidebar-item-tag', { hasText: `#${newId}` })).toBeVisible();
  await ann.editor.click();
  await ann.page.keyboard.type('fresh');

  const bob = await openUser(browser, newId);
  await expect(bob.editor).toHaveValue('fresh');
  await ann.context.close();
  await bob.context.close();
});
