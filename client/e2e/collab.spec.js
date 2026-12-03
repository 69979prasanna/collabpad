// End-to-end: real browsers, real app, real server. Each test uses its own room
// and each simulated user its own browser context (separate tab storage).
import { test, expect } from '@playwright/test';

const room = (testInfo) => `e2e-${testInfo.testId.slice(0, 10)}-${Date.now() % 100000}`;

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
  await page.goto(`/?room=${room(testInfo)}`);
  await expect(page.getByLabel('Status: Connected')).toBeVisible();
  await expect(page.getByLabel('Code and text collaborative editor')).toHaveValue('');
});

test('two users see each other type, including edits in the middle', async ({ browser }, testInfo) => {
  const id = room(testInfo);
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
  const id = room(testInfo);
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
  const id = room(testInfo);
  const ann = await openUser(browser, id);
  const bob = await openUser(browser, id);
  expect(await siteIdOf(ann.page)).not.toBe(await siteIdOf(bob.page));
  await ann.context.close();
  await bob.context.close();
});

test('collaborators appear and disappear', async ({ browser }, testInfo) => {
  const id = room(testInfo);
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
  const id = room(testInfo);
  const ann = await openUser(browser, id);
  await ann.editor.click();
  await ann.page.keyboard.type('persist me');
  await ann.page.waitForTimeout(300); // let the last ops reach the server

  await ann.page.reload();
  await expect(ann.page.getByLabel('Status: Connected')).toBeVisible();
  await expect(ann.page.getByLabel('Code and text collaborative editor')).toHaveValue('persist me');
  await ann.context.close();
});
