'use strict';
// Share links: the note first, then a link that holds both texts; opening
// it in a new page gives the same comparison; damaged links open nothing.
const { test, expect } = require('@playwright/test');
const { openMenu, FILE_URL } = require('./helpers.js');

const clipboard = () => {
  window.__copied = null;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } });
};

async function open(page, side, name, text) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator(`#source-${side}`)).toHaveText(name);
}

test('copy a share link, open it in a new page: the same comparison', async ({ page, browser, baseURL }) => {
  await page.addInitScript(clipboard);
  await page.goto('./');
  await open(page, 'a', 'old.txt', 'Caf\u00e9 \ud83d\udc4d\r\nSecond LINE\r\nthird\r\n');
  await open(page, 'b', 'new.txt', 'caf\u00e9 \ud83d\udc4d\r\nsecond line\r\nfourth\r\n');
  await page.locator('#options-toggle').click();
  await page.getByLabel('Upper and lower case').check();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const summary = await page.locator('#summary').textContent();
  expect(summary).toBe('1 added \u00b7 1 removed');
  await openMenu(page);
  await page.getByRole('button', { name: 'Copy share link' }).click();
  // First the note, in the page.
  const note = page.getByRole('alertdialog');
  await expect(note).toHaveText(/Anyone with this link can read both texts\. It\u2019s not stored anywhere \u2014 the text is inside the link\./);
  await note.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.locator('#status')).toHaveText('Share link copied. Anyone with it can read both texts.');
  const url = await page.evaluate(() => window.__copied);
  expect(url).toMatch(/#s1=[A-Za-z0-9_-]+$/);
  // A new page in a fresh browser profile (no saved options) opens it.
  const fresh = await browser.newContext({ baseURL });
  const other = await fresh.newPage();
  const requests = [];
  other.on('request', (r) => requests.push(r.url()));
  await other.goto(url);
  await expect(other.locator('#status')).toHaveText('Opened from a shared link.');
  await expect(other.locator('#summary')).toHaveText(summary);
  await expect(other.locator('#chip-a .chip-text')).toHaveText('Original \u00b7 old.txt \u00b7 3 lines \u00b7 UTF-8');
  expect(await other.evaluate(() => App.state().compared)).toEqual({ a: 'Caf\u00e9 \ud83d\udc4d\r\nSecond LINE\r\nthird\r\n', b: 'caf\u00e9 \ud83d\udc4d\r\nsecond line\r\nfourth\r\n' });
  expect(await other.evaluate(() => App.state().settings.ignoreCase)).toBe(true);
  // The options apply but aren't saved; the link leaves the address bar.
  expect(await other.evaluate(() => localStorage.getItem('text-diff.settings'))).toBeNull();
  expect(other.url()).not.toContain('#');
  // The fragment never reached the server.
  expect(requests.filter((r) => r.includes('s1='))).toEqual([]);
  await fresh.close();
});

test('damaged links open nothing; too-long comparisons get no link', async ({ page }) => {
  await page.addInitScript(clipboard);
  await page.goto('./#s1=AQAAAAB-tampered-data');
  await expect(page.locator('#status')).toHaveText('This shared link is damaged or incomplete, so nothing was opened.');
  await expect(page.locator('#results')).toBeHidden();
  await expect(page.locator('#text-a')).toHaveValue('');
  // A new link in the same tab is read too.
  await page.evaluate(() => { location.hash = 's1=%%%'; });
  await expect(page.locator('#status')).toHaveText('This shared link is damaged or incomplete, so nothing was opened.');
  // Random text barely compresses: 2 \u00d7 20,000 characters is too long.
  const random = (seed) => { let x = seed; return Array.from({ length: 20000 }, () => { x = (x * 48271) % 2147483647; return String.fromCharCode(33 + (x % 90)); }).join(''); };
  await page.evaluate(([a, b]) => { App.setText('a', a); App.setText('b', b); }, [random(7), random(11)]);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
  await openMenu(page);
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.locator('#status')).toHaveText('Too long to share as a link \u2014 use Download patch or Export report instead.');
  expect(await page.evaluate(() => window.__copied)).toBeNull();
});

test('a link copied from a file on disk points at the public site, never the local path', async ({ page }) => {
  await page.addInitScript(clipboard);
  await page.goto(FILE_URL);
  await page.locator('#text-a').fill('one\n');
  await page.locator('#text-b').fill('two\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await openMenu(page);
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.locator('#status')).toHaveText('Share link copied. Anyone with it can read both texts.');
  const url = await page.evaluate(() => window.__copied);
  expect(url.startsWith('https://xitas.github.io/text-diff/#s1=')).toBe(true);
  expect(url).not.toContain('file:');
  const local = decodeURIComponent(FILE_URL.replace(/^file:\/+/, '').replace(/index\.html$/, ''));
  expect(url.toLowerCase()).not.toContain(local.toLowerCase());
  // Nothing but the public address and the data.
  expect(url).toMatch(/^https:\/\/xitas\.github\.io\/text-diff\/#s1=[A-Za-z0-9_-]+$/);
});
