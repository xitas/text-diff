'use strict';
// The installable app: the manifest only over http(s), the theme color
// following the theme, and files opened with the installed app.
const { test, expect } = require('@playwright/test');
const { FILE_URL, watch } = require('./helpers.js');

test('the manifest is linked only when served; theme colors follow the theme', async ({ page, browser }) => {
  await page.goto('./');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe('manifest.webmanifest');
  const manifest = await page.evaluate(() => document.querySelector('link[rel="manifest"]').href);
  expect(manifest).toMatch(/\/text-diff\/manifest\.webmanifest$/);
  const res = await page.request.get('manifest.webmanifest');
  expect(res.headers()['content-type']).toContain('application/manifest+json');
  expect((await res.json()).icons.length).toBe(3);
  // The browser's color around the app: each theme's own, or the one picked.
  const colors = () => page.locator('meta[name="theme-color"]').evaluateAll((ms) => ms.map((m) => m.content));
  expect(await colors()).toEqual(['#f2f2f2', '#1c1c1c']);
  await page.getByRole('button', { name: 'Dark theme' }).click();
  await expect.poll(colors).toEqual(['#1c1c1c', '#1c1c1c']);
  await page.getByRole('button', { name: 'Light theme' }).click();
  await expect.poll(colors).toEqual(['#f2f2f2', '#f2f2f2']);
  // Opened as a file: no manifest at all, and no errors.
  const local = await browser.newPage();
  const seen = watch(local);
  await local.goto(FILE_URL);
  await expect(local.getByRole('button', { name: 'Compare', exact: true })).toBeVisible();
  expect(await local.locator('link[rel="manifest"]').count()).toBe(0);
  expect(seen.errors).toEqual([]);
  await local.close();
});

test('files opened with the installed app: first to Original, second to Changed, then compare', async ({ page }) => {
  // A stand-in for the launch queue Chromium gives an installed app.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer(fn) { window.__launch = fn; } } });
  });
  await page.goto('./');
  await page.evaluate(() => {
    const handle = (name, text) => ({ getFile: () => Promise.resolve(new File([text], name, { type: 'text/plain' })) });
    window.__launch({ files: [handle('old.txt', 'one\ntwo\n'), handle('new.txt', 'one\nthree\n'), handle('extra.txt', 'ignored')] });
  });
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  await expect(page.locator('#chip-a .chip-text')).toHaveText('Original \u00b7 old.txt \u00b7 2 lines \u00b7 UTF-8');
  await expect(page.locator('#chip-b .chip-text')).toHaveText('Changed \u00b7 new.txt \u00b7 2 lines \u00b7 UTF-8');
});
