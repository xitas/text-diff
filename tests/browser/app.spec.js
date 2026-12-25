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

// A stand-in for the browser offering to install (headless browsers never
// do); its prompt() is recorded.
const offerInstall = (page) => page.evaluate(() => {
  window.__prompted = 0;
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = () => { window.__prompted++; };
  window.dispatchEvent(e);
});

test('Install app in the header when offered; \u00d7 hides it for good, the menu keeps it', async ({ page }) => {
  await page.goto('./');
  const offer = page.locator('#install-offer');
  await expect(offer).toBeHidden();
  await offerInstall(page);
  await expect(offer.getByRole('button', { name: 'Install app' })).toBeVisible();
  await offer.getByRole('button', { name: 'Install app' }).click();
  expect(await page.evaluate(() => window.__prompted)).toBe(1);
  await expect(offer).toBeHidden();
  // Offered again: \u00d7 stops the header offer, remembered.
  await offerInstall(page);
  await offer.getByRole('button', { name: 'Don\u2019t offer to install again' }).click();
  await expect(offer).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('text-diff.installDismissed'))).toBe('1');
  await page.reload();
  await offerInstall(page);
  await expect(offer).toBeHidden();
  // The menu still has it.
  await page.locator('#text-a').fill('a\n');
  await page.locator('#text-b').fill('b\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Install app' }).click();
  expect(await page.evaluate(() => window.__prompted)).toBe(1);
});

test('on a phone, Install app sits in the header\u2019s second row, not the bottom bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await offerInstall(page);
  const button = page.locator('#install-header');
  await expect(button).toBeVisible();
  const [b, theme, pill] = await Promise.all([button.boundingBox(), page.locator('.theme-switch').boundingBox(), page.locator('#privacy-pill').boundingBox()]);
  expect(b.y).toBeGreaterThanOrEqual(theme.y + theme.height - 1);
  expect(Math.abs((b.y + b.height / 2) - (pill.y + pill.height / 2))).toBeLessThan(20);
  expect(b.height).toBeGreaterThanOrEqual(44);
  expect(await page.locator('header #install-header').count()).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('inside another page the app doesn\u2019t start: a short message and a way out', async ({ page, baseURL }) => {
  await page.setContent(`<!DOCTYPE html><iframe src="${baseURL}" width="800" height="400" title="Embedded"></iframe>`);
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('.framed p')).toHaveText('Text Diff can\u2019t run inside another page.');
  const link = frame.getByRole('link', { name: 'Open Text Diff in its own tab' });
  await expect(link).toHaveAttribute('href', baseURL);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener');
  await expect(frame.locator('#compare, #text-a, textarea')).toHaveCount(0);
  // On its own the page starts as usual.
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeVisible();
  expect(await page.evaluate(() => !!App.framed)).toBe(false);
});
