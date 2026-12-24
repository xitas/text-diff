'use strict';
// Copy patch and Download patch: the patch applies, with git, to the first
// text and gives exactly the second; notes say when the view hid things.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, expect } = require('@playwright/test');
const { applyPatch } = require('../helpers/apply-patch.js');
const { openMenu, compareNow } = require('./helpers.js');

async function download(page) {
  await openMenu(page);
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download patch' }).click();
  const d = await wait;
  return { name: d.suggestedFilename(), text: fs.readFileSync(await d.path(), 'utf8') };
}

async function openFile(page, side, name, content) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
}

test('Download patch for typed texts gives a standard patch that applies', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('one\ntwo\nthree\n');
  await page.locator('#text-b').fill('one\n2\nthree');
  await compareNow(page);
  await expect(page.locator('#summary')).not.toHaveText('');
  const { name, text } = await download(page);
  expect(name).toBe('changes.patch');
  expect(text).toBe('--- a\n+++ b\n@@ -1,3 +1,3 @@\n one\n-two\n-three\n+2\n+three\n\\ No newline at end of file\n');
  expect(applyPatch('one\ntwo\nthree\n', text)).toBe('one\n2\nthree');
  await expect(page.locator('#status')).toHaveText('Patch downloaded as changes.patch.');
});

test('Copy patch puts the same patch on the clipboard', async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = null;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } });
  });
  await page.goto('./');
  await page.locator('#text-a').fill('alpha\nbeta\n');
  await page.locator('#text-b').fill('alpha\ngamma\n');
  await compareNow(page);
  await expect(page.locator('#summary')).not.toHaveText('');
  await openMenu(page);
  await page.getByRole('button', { name: 'Copy patch' }).click();
  await expect(page.locator('#status')).toHaveText('Patch copied.');
  const copied = await page.evaluate(() => window.__copied);
  expect(copied).toBe('--- a\n+++ b\n@@ -1,2 +1,2 @@\n alpha\n-beta\n+gamma\n');
  expect((await download(page)).text).toBe(copied);
});

test('files: names in the headers, CRLF kept, a note for hidden differences, and git apply works', async ({ page }) => {
  const a = 'first\r\nsecond\r\nthird\r\n';
  const b = 'first\nsecond\nTHIRD\n';
  await page.goto('./');
  await openFile(page, 'a', 'report.txt', a);
  await openFile(page, 'b', 'report.txt', b);
  await compareNow(page);
  // The view (line endings treated the same) shows one change...
  await expect(page.locator('#summary')).toHaveText('1 changed');
  // ...but the patch describes the exact texts, and says so.
  await expect(page.locator('#patch-note')).toHaveText('The patch describes the texts exactly, including differences the options hide in the view.');
  const { name, text } = await download(page);
  expect(name).toBe('report.patch');
  expect(text.startsWith('--- a/report.txt\n+++ b/report.txt\n')).toBe(true);
  expect(text).toContain('-first\r\n');
  expect(applyPatch(a, text)).toBe(b);
  // Real git apply on the downloaded patch.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'text-diff-patch-'));
  try {
    fs.writeFileSync(path.join(dir, 'report.txt'), a);
    fs.writeFileSync(path.join(dir, 'p.patch'), text);
    execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', 'p.patch'], { cwd: dir });
    expect(fs.readFileSync(path.join(dir, 'report.txt'), 'utf8')).toBe(b);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('identical texts: no patch, and the buttons say so', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('same\n');
  await page.locator('#text-b').fill('same\n');
  await compareNow(page);
  await expect(page.locator('#summary')).toHaveText('The texts are identical');
  await openMenu(page);
  await expect(page.getByRole('button', { name: 'Download patch' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Copy patch' })).toBeDisabled();
  await expect(page.locator('#patch-note')).toHaveText('The texts are exactly the same, so there is no patch.');
});
