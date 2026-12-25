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

const build = require('../helpers/doc-build.js');

test('Document layout: Redline, the sidebar, kinds, and clicking a change', async ({ page }) => {
  await page.goto('./');
  await open(page, 'a', 'contract-v1.docx');
  await open(page, 'b', 'contract-v2.docx');
  await expect(page.locator('#doc-b')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  // Redline by default; the saved view is not changed.
  await expect(page.locator('input[name="view"][value="redline"]')).toBeChecked();
  expect(await page.evaluate(() => App.state().settings.view)).toBe('split');
  const view = page.locator('#diff');
  await expect(view).toHaveClass(/font-proportional/);
  // The summary card and the list of changes.
  const side = page.getByRole('complementary');
  await expect(side).toBeVisible();
  await expect(side.locator('#doc-counts dd')).toHaveText(['+1', '\u22121', '3', '0']);
  await expect(side.locator('#doc-percent')).toHaveText('9% of the text changed');
  await expect(side.locator('#doc-pages')).toBeHidden();
  const items = side.locator('.change-item');
  await expect(items).toHaveCount(4);
  await expect(items.locator('.change-loc')).toHaveText(['p.1', 'p.1', 'p.1', 'p.2']);
  await expect(items.nth(1)).toHaveAttribute('aria-label', 'Change 2, changed, Page 1: The Client shall pay each invoice\u2026');
  // Clicking a change makes it current: an inverted item, and the outline.
  await items.nth(2).click();
  await expect(page.locator('#position')).toHaveText('3 of 4');
  await expect(items.nth(2)).toHaveAttribute('aria-current', 'true');
  const [bg, text] = await items.nth(2).evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(document.body).color]);
  expect(bg).toBe(text);
  await expect(view.locator('.row[data-change="2"]').first()).toBeInViewport();
  await expect(view.locator('.row[data-change="2"] .doc-cell-label')).toHaveText('Table, row 2, cell 2');
  // Moving with the arrows moves the inverted item too.
  await page.locator('#next').click();
  await expect(items.nth(3)).toHaveAttribute('aria-current', 'true');
  await expect(items.nth(2)).not.toHaveAttribute('aria-current', 'true');
  // Headings and list items keep their kind.
  await expect(view.locator('.doc-heading.doc-h2 .text', { hasText: '2. Fees and payment' })).toBeVisible();
  await expect(view.locator('.box.added .doc-marker')).toHaveText('\u2022');
  // Other views work on the paragraphs, for this session only.
  await page.locator('label:has(input[name="view"][value="split"]) span').click();
  await expect(view).toHaveClass(/mode-split/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('text-diff.settings') || '{}').view)).toBeUndefined();
  await page.locator('label:has(input[name="view"][value="redline"]) span').click();
  // Patches are of the extracted text.
  await expect(page.locator('#patch-note')).toHaveText('The patch describes the extracted text of the documents, not the files themselves.');
  // The file bar opens the extracted text.
  await page.locator('#chip-b').getByRole('button', { name: 'View the extracted text of the changed document' }).click();
  await expect(page.getByRole('dialog', { name: 'Extracted text of contract-v2.docx' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Typed texts afterwards use the saved view, without a sidebar.
  await page.getByRole('button', { name: 'New comparison' }).click();
  await page.locator('#text-a').fill('one\n');
  await page.locator('#text-b').fill('two\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(view).toHaveClass(/mode-split/);
  await expect(side).toBeHidden();
});

test('an OpenDocument file against a Word file, and "+ N more" by keyboard', async ({ page }) => {
  await page.goto('./');
  await open(page, 'a', 'contract-v1.docx');
  await open(page, 'b', 'contract-v2.odt');
  await expect(page.locator('#doc-b .doc-card-title')).toHaveText('OpenDocument text');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  // The same text as the Word version, so the same changes.
  await expect(page.locator('#doc-counts dd')).toHaveText(['+1', '\u22121', '3', '0']);
  await expect(page.locator('#chip-b .chip-text')).toHaveText('Changed \u00b7 contract-v2.odt \u00b7 2 pages \u00b7 OpenDocument text');
  // Twelve separate changes: eight are listed, then "+ 4 more".
  await page.getByRole('button', { name: 'New comparison' }).click();
  const sections = (word) => Array.from({ length: 12 }, (_, i) => [{ h: 2, text: `Section ${i + 1}` }, { p: `Clause ${i + 1} is ${word} for this part of the agreement.` }]).flat();
  for (const [side, name, word] of [['a', 'old.docx', 'binding'], ['b', 'new.docx', 'final']]) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
    await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: build.docx(sections(word)) });
    await expect(page.locator(`#doc-${side}`)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const items = page.locator('.change-item');
  await expect(items).toHaveCount(8);
  const more = page.locator('#doc-more');
  await expect(more).toHaveText('+ 4 more');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toBeHidden();
  await expect(items).toHaveCount(12);
  await expect(items.nth(8)).toBeFocused();
  await expect(items.nth(8)).toHaveAttribute('aria-label', 'Change 9, changed, Section 9: Clause 9 is final for this\u2026');
  await page.keyboard.press('Enter');
  await expect(page.locator('#position')).toHaveText('9 of 12');
});

test('phone: the sidebar is a Changes sheet opened from the bottom bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await open(page, 'a', 'contract-v1.docx');
  await page.getByRole('tab', { name: 'Changed' }).click();
  await open(page, 'b', 'contract-v2.docx');
  await expect(page.locator('#doc-b')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const sheet = page.locator('#doc-sidebar');
  await expect(sheet).toBeHidden();
  const button = page.locator('#sheet-open');
  await expect(button).toBeVisible();
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(sheet).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet.locator('.change-item').first()).toBeFocused();
  // Escape closes it and gives focus back.
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(button).toBeFocused();
  // Picking a change closes the sheet and jumps there.
  await button.click();
  await sheet.locator('.change-item').nth(3).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('#position')).toHaveText('4 of 4');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a paragraph that only became a heading is a change, with a quiet note', async ({ page }) => {
  await page.goto('./');
  const doc = (heading) => build.docx([heading ? { h: 2, text: 'Payment terms' } : { p: 'Payment terms' }, { p: 'The Client pays within thirty days.' }]);
  for (const [side, buffer] of [['a', doc(false)], ['b', doc(true)]]) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
    await (await chooser).setFiles({ name: `${side}.docx`, mimeType: 'application/octet-stream', buffer });
    await expect(page.locator(`#doc-${side}`)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#counters span')).toHaveText(['~1']);
  await expect(page.locator('#diff .redline-row.pair .kind-note')).toHaveText('Now a heading 2');
  await expect(page.locator('.change-item .change-label')).toHaveText(['Payment terms']);
  await expect(page.locator('#position')).toHaveText('1 change');
  await page.locator('label:has(input[name="view"][value="split"]) span').click();
  await expect(page.locator('#diff .cell-right .kind-note')).toHaveText('Now a heading 2');
});
