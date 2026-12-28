'use strict';
// A small smoke suite for WebKit (Safari's engine): the main paths once.
// Chromium and Firefox run the full suite instead.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect, devices } = require('@playwright/test');
const { FILE_URL, watch, openMenu } = require('./helpers.js');
const B = require('../helpers/pdf-build.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');

async function open(page, side, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(file);
}

async function example(page) {
  await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#counters span')).toHaveText(['+4', '\u22123', '~3', '\u2195\ufe0e1']);
}

test('the start screen loads with no errors', async ({ page }) => {
  const seen = watch(page);
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Text Diff' })).toBeVisible();
  await expect(page.locator('#drop-a')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare', exact: true })).toBeVisible();
  expect(seen.errors).toEqual([]);
});

test('the example compares, with counters, navigation and the change map', async ({ page }) => {
  await page.goto('./');
  await example(page);
  await page.getByRole('button', { name: 'Next change' }).click();
  await expect(page.locator('#position')).toHaveText('1 of 5');
  await expect(page.locator('.current-box')).toBeVisible();
  await expect(page.locator('#change-map')).toBeVisible();
});

test('every view draws, and Redline joins paragraphs', async ({ page }) => {
  await page.goto('./');
  await example(page);
  for (const view of ['inline', 'changes', 'redline', 'split']) {
    await page.locator(`label:has(input[name="view"][value="${view}"]) span`).click();
    await expect(page.locator('#diff')).toHaveClass(new RegExp(view === 'split' ? 'mode-split' : view === 'redline' ? 'mode-redline' : 'mode-inline'));
    await expect(page.locator('#diff .row').first()).toBeVisible();
  }
  await page.locator('label:has(input[name="view"][value="redline"]) span').click();
  await expect(page.locator('#diff .redline-row.pair').filter({ hasText: 'Thanks to everyone' }).locator('ins.word')).toHaveText(['reported bugs in']);
});

test('two Word files open in the Document layout', async ({ page }) => {
  await page.goto('./');
  await open(page, 'a', path.join(DIR, 'contract-v1.docx'));
  await open(page, 'b', path.join(DIR, 'contract-v2.docx'));
  await expect(page.locator('#doc-b .doc-card-title')).toHaveText('Word document');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#doc-counts dd')).toHaveText(['+1', '\u22121', '3', '0']);
  await expect(page.locator('.change-item')).toHaveCount(4);
});

test('a PDF is read', async ({ page }) => {
  await page.goto('./');
  await open(page, 'a', { name: 'terms.pdf', mimeType: 'application/pdf', buffer: B.document([{ h: 'Payment terms' }, { p: 'The Client shall pay each invoice within thirty days.' }]) });
  await expect(page.locator('#doc-a .doc-card-title')).toHaveText('PDF document');
  await page.locator('#doc-a').getByRole('button', { name: 'View extracted text' }).click();
  // (One page: its running header isn't repeated, so it stays as text.)
  await expect(page.locator('#extracted-text')).toHaveValue(/^Master services agreement - draft\nPayment terms\nThe Client shall pay each invoice within thirty days\.\n$/);
});

test('a share link opens the same comparison in a new page', async ({ page, browser, baseURL }) => {
  await page.addInitScript(() => {
    window.__copied = null;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } });
  });
  await page.goto('./');
  await example(page);
  await openMenu(page);
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.locator('#status')).toHaveText('Share link copied. Anyone with it can read both texts.');
  const url = await page.evaluate(() => window.__copied);
  const fresh = await browser.newContext({ baseURL });
  const other = await fresh.newPage();
  await other.goto(url);
  await expect(other.locator('#status')).toHaveText('Opened from a shared link.');
  await expect(other.locator('#counters span')).toHaveText(['+4', '\u22123', '~3', '\u2195\ufe0e1']);
  await fresh.close();
});

test('a report exports and opens', async ({ page, context }, info) => {
  await page.goto('./');
  await example(page);
  await openMenu(page);
  await page.getByRole('button', { name: 'Export report' }).click();
  const wait = page.waitForEvent('download');
  await page.getByRole('dialog', { name: 'Export report' }).getByRole('button', { name: 'Export' }).click();
  const file = info.outputPath('report.html');
  await (await wait).saveAs(file);
  const report = await context.newPage();
  await report.goto(pathToFileURL(file).href);
  await expect(report.locator('h1')).toHaveText('Comparison of the original text and the changed text');
  await expect(report.locator('del').first()).toBeVisible();
});

// The iPhone's screen, touch and user agent (WebKit is the project's
// browser already).
const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
void defaultBrowserType;

test.describe('on an iPhone', () => {
  test.use(iphone);
  test('tabs, the bottom bar and no sideways scrolling', async ({ page }) => {
    await page.goto('./');
    await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Result' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#diff')).toHaveClass(/mode-inline/);
    await page.getByRole('button', { name: 'Next change' }).click();
    await expect(page.locator('#position')).toHaveText('1 of 5');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  });
});

test('opened as a file, it compares', async ({ page }) => {
  const seen = watch(page);
  await page.goto(FILE_URL);
  await page.locator('#text-a').fill('one\ntwo\n');
  await page.locator('#text-b').fill('one\nthree\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  expect(seen.errors).toEqual([]);
});

// Opened as a file, WebKit starts Blob workers but lets them read no File or
// Blob. The page reads each file itself and sends the worker only bytes, so
// Word, OpenDocument and PDF files (with a character map) still work.
test('opened as a file: a Word file, an OpenDocument file and a PDF are read', async ({ page }) => {
  const seen = watch(page);
  await page.goto(FILE_URL);
  await open(page, 'a', path.join(DIR, 'contract-v1.docx'));
  await open(page, 'b', path.join(DIR, 'contract-v2.odt'));
  await expect(page.locator('#doc-a .doc-card-title')).toHaveText('Word document');
  await expect(page.locator('#doc-b .doc-card-title')).toHaveText('OpenDocument text');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('.change-item').first()).toBeVisible();
  await expect(page.locator('#doc-counts dd').first()).toHaveText(/^\+\d+$/);
  await page.getByRole('button', { name: 'Edit texts' }).click();
  const japanese = '\u65e5\u672c\u8a9e\u306e\u5951\u7d04\u66f8';
  await open(page, 'a', { name: 'japanese.pdf', mimeType: 'application/pdf', buffer: B.pdf([{ lines: [{ x: 72, y: 700, size: 12, text: japanese, cjk: true }] }]) });
  await expect(page.locator('#doc-a .doc-card-title')).toHaveText('PDF document');
  await page.locator('#doc-a').getByRole('button', { name: 'View extracted text' }).click();
  await expect(page.locator('#extracted-text')).toHaveValue(japanese + '\n');
  // Which reader did the work: reported, not required (any one is fine).
  test.info().annotations.push({ type: 'readers', description: JSON.stringify(await page.evaluate(() => ({ compare: App.runner(), pdf: App.pdfReader() }))) });
  expect(seen.errors).toEqual([]);
});

test('merge mode: choose a change and see the merged result', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('same\nold\n');
  await page.locator('#text-b').fill('same\nnew\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.locator('#diff').focus();
  await page.keyboard.press('m');
  await page.locator('.merge-choice[data-change="0"][data-choice="b"]').click();
  await expect(page.locator('#merge-count')).toHaveText('1 of 1 decided');
  await expect(page.locator('#merged')).toHaveValue('same\nnew\n');
});
