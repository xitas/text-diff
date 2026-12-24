'use strict';
// Word and OpenDocument files: reading them (in the worker or on the
// page), refusing what can't be read, and the Document layout.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { FILE_URL, watch } = require('./helpers.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');

async function open(page, side, name) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(path.join(DIR, name));
}

for (const [mode, setup] of [['worker', null], ['page', () => { delete window.Worker; }]]) {
  test(`two Word files: cards, Compare and the extracted text (${mode})`, async ({ page }) => {
    if (setup) await page.addInitScript(setup);
    await page.goto('./');
    await expect.poll(() => page.evaluate(() => App.runner())).toBe(mode === 'worker' ? 'worker' : 'page');
    await open(page, 'a', 'contract-v1.docx');
    await open(page, 'b', 'contract-v2.docx');
    const card = page.locator('#doc-a');
    await expect(card).toBeVisible();
    await expect(card.locator('.doc-card-title')).toHaveText('Word document');
    await expect(card.locator('.doc-card-size')).toHaveText(/^2 pages \u00b7 19 paragraphs \u00b7 \d+ words$/);
    await expect(page.locator('#text-a')).toBeHidden();
    await expect(page.locator('#source-a')).toHaveText('contract-v1.docx');
    await expect(page.locator('#file-info-a .file-name')).toHaveText(/ \u00b7 Word document$/);
    await expect(page.locator('#doc-b')).toBeVisible();
    // The extracted text, read-only, is what is compared.
    await card.getByRole('button', { name: 'View extracted text' }).click();
    const dialog = page.getByRole('dialog', { name: 'Extracted text of contract-v1.docx' });
    await expect(dialog).toBeVisible();
    const text = dialog.getByRole('textbox');
    await expect(text).toHaveAttribute('readonly', '');
    expect((await text.inputValue()).split('\n').slice(0, 2)).toEqual(['Master services agreement', expect.stringMatching(/^This agreement is made/)]);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(page.locator('#chip-a .chip-text')).toHaveText('Original \u00b7 contract-v1.docx \u00b7 2 pages \u00b7 Word document');
    await expect(page.locator('#summary')).toContainText('changed');
    expect(await page.evaluate(() => App.state().compared.a.startsWith('Master services agreement\n'))).toBe(true);
  });
}

test('a refused file keeps the box as it was, and says why', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('my own text\n');
  for (const [name, why] of [
    ['old.doc', 'old.doc is an old Word file (.doc). Save it as .docx in Word or LibreOffice and open it again.'],
    ['password.docx', 'password.docx is protected with a password. Remove the password in Word or LibreOffice, save it, and open it again.'],
    ['broken.docx', /^broken\.docx is damaged .*, so it was not opened\.$/],
    ['bomb.docx', /^bomb\.docx unpacks to more than it says .*, so it was not opened\.$/],
  ]) {
    await open(page, 'a', name);
    await expect(page.locator('#status')).toHaveText(why);
    await expect(page.locator('#text-a')).toHaveValue('my own text\n');
    await expect(page.locator('#text-a')).toBeVisible();
    await expect(page.locator('#doc-a')).toBeHidden();
  }
});

test('from file:// a document is read by the worker that starts there (Blob in Chromium)', async ({ page, browserName }) => {
  const seen = watch(page);
  await page.goto(FILE_URL);
  await expect.poll(() => page.evaluate(() => App.runner())).toBe(browserName === 'chromium' ? 'blob-worker' : 'worker');
  await open(page, 'a', 'features.odt');
  await expect(page.locator('#doc-a .doc-card-title')).toHaveText('OpenDocument text');
  await expect(page.locator('#file-note-a')).toHaveText('Tracked changes were read as if all were accepted. Comments are not compared. Headers and footers are not compared.');
  expect(seen.errors).toEqual([]);
});
