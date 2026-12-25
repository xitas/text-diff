'use strict';
// Offline use (Chromium, served at /text-diff/): the service worker saves
// the app, it works offline, pdf.js is saved on first use or when asked,
// a new version waits for the person to reload, and other apps' caches on
// the same site are left alone. From a file there is no worker at all.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { FILE_URL, watch, openMenu } = require('./helpers.js');
const B = require('../helpers/pdf-build.js');

test.skip(({ browserName }) => browserName !== 'chromium', 'Service worker tests run in Chromium');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');
const pdf = { name: 'terms.pdf', mimeType: 'application/pdf', buffer: B.pdf([{ lines: [{ x: 72, y: 700, text: 'Payment terms apply.' }] }]) };

async function open(page, side, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(file);
}

async function ready(page) {
  await page.goto('./');
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
  await expect(page.locator('#privacy-pill')).toHaveAttribute('title', 'Your texts and files stay on this device. Works offline.');
}

test('offline: the app, a comparison and a Word file; PDFs once saved for offline use', async ({ page, context }) => {
  await ready(page);
  await context.setOffline(true);
  await page.reload();
  await page.locator('#text-a').fill('one\ntwo\n');
  await page.locator('#text-b').fill('one\nthree\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  // A Word file reads offline: its reader is part of the app.
  await page.getByRole('button', { name: 'Edit texts' }).click();
  await open(page, 'a', path.join(DIR, 'contract-v1.docx'));
  await expect(page.locator('#doc-a .doc-card-title')).toHaveText('Word document');
  // A PDF needs pdf.js, not saved yet: a clear message, the box kept.
  await open(page, 'b', pdf);
  await expect(page.locator('#status')).toHaveText('terms.pdf can\u2019t be read offline yet. Go online once, or choose \u201cMake PDF reading available offline\u201d in the \u22ef menu, and open it again.');
  await expect(page.locator('#text-b')).toHaveValue('one\nthree\n');
  // Online again, the next PDF gets a fresh worker (not the page).
  await context.setOffline(false);
  await open(page, 'b', pdf);
  await expect(page.locator('#doc-b .doc-card-title')).toHaveText('PDF document');
  expect(await page.evaluate(() => App.pdfReader())).toBe('blob-worker');
  // Save PDF reading for offline use, from the menu.
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await openMenu(page);
  await page.getByRole('button', { name: /^Make PDF reading available offline \(1\.\d MB\)$/ }).click();
  await expect(page.locator('#status')).toHaveText(/^PDF reading now works offline \(1\.\d MB saved\)\.$/);
  await context.setOffline(true);
  await page.reload();
  await open(page, 'b', pdf);
  await expect(page.locator('#doc-b .doc-card-title')).toHaveText('PDF document');
  await context.setOffline(false);
  // Nothing but the app's own files is saved; never a share link's text.
  await page.goto('./#s1=AQAAAAB-not-a-real-link');
  const keys = await page.evaluate(async () => {
    const out = [];
    for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) out.push(req.url);
    return out;
  });
  expect(keys.length).toBeGreaterThan(30);
  for (const url of keys) {
    expect(url).toMatch(/\/text-diff\/(index\.html|manifest\.webmanifest|assets\/(css|js|icons|vendor\/pdfjs)\/[^?#]+)$/);
  }
});

test('a new version waits for Reload, never during a merge; other apps\u2019 caches stay', async ({ page, context }) => {
  await ready(page);
  await page.evaluate(async () => {
    await (await caches.open('other-app-v1')).put('/other-app/data', new Response('keep me'));
    await caches.open('text-diff-shell-old');
  });
  // The next sw.js the browser fetches is a new version (the local
  // server's test hook changes its revision for this cookie).
  await context.addCookies([{ name: 'text-diff-test-sw', value: 'r2', url: page.url() }]);
  await page.locator('#text-a').fill('one\n');
  await page.locator('#text-b').fill('two\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  // Merging: the bar keeps out of the way, even once the update is ready.
  await page.locator('#diff').focus();
  await page.keyboard.press('m');
  await expect(page.locator('#merge-bar')).toBeVisible();
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting), { timeout: 15000 }).toBe(true);
  const bar = page.locator('#update-bar');
  await expect(bar).toBeHidden();
  await page.getByRole('button', { name: 'Exit merge' }).click();
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(bar).toBeVisible();
  await expect(bar).toHaveText(/A new version is ready\s*\u00b7\s*Reload/);
  // It never reloads by itself.
  expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);
  const reloaded = page.waitForEvent('load');
  await bar.getByRole('button', { name: 'Reload' }).click();
  await reloaded;
  await expect.poll(() => page.evaluate(async () => {
    const c = navigator.serviceWorker.controller;
    if (!c) return '';
    const reply = await new Promise((resolve) => { const ch = new MessageChannel(); ch.port1.onmessage = (e) => resolve(e.data); c.postMessage({ type: 'version' }, [ch.port2]); });
    return reply.revision;
  }), { timeout: 15000 }).toBe('r2');
  await expect(page.locator('#update-bar')).toBeHidden();
  const names = await page.evaluate(() => caches.keys());
  expect(names).toContain('other-app-v1');
  expect(names).not.toContain('text-diff-shell-old');
  expect(await page.evaluate(async () => (await (await caches.open('other-app-v1')).match('/other-app/data')).text())).toBe('keep me');
});

test('from a file: no service worker, no manifest, no errors', async ({ page }) => {
  const seen = watch(page);
  await page.goto(FILE_URL);
  await page.locator('#text-a').fill('a\n');
  await page.locator('#text-b').fill('b\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  expect(await page.evaluate(() => (navigator.serviceWorker ? navigator.serviceWorker.controller : null))).toBeNull();
  await expect(page.locator('#privacy-pill')).toHaveAttribute('title', 'Your texts and files stay on this device.');
  await openMenu(page);
  await expect(page.locator('#menu-offline-pdf')).toBeHidden();
  await expect(page.locator('#menu-install')).toBeHidden();
  expect(seen.requests.filter((u) => /sw\.js|manifest/.test(u))).toEqual([]);
  expect(seen.errors).toEqual([]);
});
