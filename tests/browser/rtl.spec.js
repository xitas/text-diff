'use strict';
// Right-to-left text (Urdu, Arabic) from PDFs and Word files: read in
// logical order and shown right to left in Redline, side by side and the
// list of changes.
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');

async function open(page, side, name) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(path.join(DIR, name));
}

test('right to left: Urdu PDFs and Arabic Word files read right to left, one word changed', async ({ page }) => {
  await page.goto('./');
  await open(page, 'a', 'urdu-v1.pdf');
  await open(page, 'b', 'urdu-v2.pdf');
  await expect(page.locator('#doc-b')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const pair = page.locator('#diff .redline-row.pair');
  await expect(pair.locator('del.word')).toHaveText(['\u062a\u06cc\u0633']);
  await expect(pair.locator('ins.word')).toHaveText(['\u067e\u06cc\u0646\u062a\u0627\u0644\u06cc\u0633']);
  expect(await pair.locator('p').evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
  expect(await page.locator('.change-label').first().evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
  // Identical copies laid out differently: no differences.
  await page.getByRole('button', { name: 'New comparison' }).click();
  await open(page, 'a', 'urdu-v1.pdf');
  await open(page, 'b', 'urdu-v1-copy.pdf');
  await expect(page.locator('#doc-b')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('The texts are identical');
  // Arabic Word files, side by side: each line reads right to left.
  await page.getByRole('button', { name: 'New comparison' }).click();
  await open(page, 'a', 'arabic-v1.docx');
  await open(page, 'b', 'arabic-v2.docx');
  await expect(page.locator('#doc-b')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.locator('label:has(input[name="view"][value="split"]) span').click();
  const cell = page.locator('#diff .cell-right .text').filter({ hasText: '\u0633\u062a\u064a\u0646' });
  expect(await cell.evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
  await expect(page.locator('#diff ins.word')).toHaveText(['\u0633\u062a\u064a\u0646']);
});
