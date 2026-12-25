'use strict';
// PDFs: read in a worker of their own (or on the page), with progress and
// Cancel, refused when they can't be read, and character maps loaded only
// when needed. Also Word's page markers in the list of changes.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { FILE_URL, watch } = require('./helpers.js');
const B = require('../helpers/pdf-build.js');
const build = require('../helpers/doc-build.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');

async function open(page, side, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(typeof file === 'string' ? path.join(DIR, file) : file);
}

const contract = (days) => B.document([
  { h: 'Payment terms' },
  { p: `The Client shall pay each invoice within ${days} days of the invoice date. Payments shall be made by bank transfer to the account named on the invoice.` },
  { pageBreak: true },
  { h: 'Termination' },
  { p: 'Either party may end this agreement with three months written notice.' },
]);
const pdfFile = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer });

for (const [mode, setup] of [['worker', null], ['page', () => { delete window.Worker; }]]) {
  test(`two PDFs in the Document layout, with pages (${mode})`, async ({ page }) => {
    if (setup) await page.addInitScript(setup);
    const seen = watch(page);
    await page.goto('./');
    await open(page, 'a', pdfFile('contract-v1.pdf', contract('thirty')));
    await open(page, 'b', pdfFile('contract-v2.pdf', contract('forty-five')));
    await expect(page.locator('#doc-b .doc-card-title')).toHaveText('PDF document');
    await expect(page.locator('#doc-b .doc-card-size')).toHaveText(/^2 pages \u00b7 4 paragraphs/);
    await expect(page.locator('#file-note-b')).toHaveText('Page numbers are the PDF\u2019s own pages. Repeated page headers, footers and page numbers are left out.');
    expect(await page.evaluate(() => App.pdfReader())).toBe(mode);
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(page.locator('#doc-pages')).toHaveText('Changes on 1 of 2 pages');
    await expect(page.locator('.change-item .change-loc')).toHaveText(['p.1']);
    await expect(page.locator('#diff .redline-row.pair del.word')).toHaveText(['thirty']);
    await expect(page.locator('#chip-b .chip-text')).toHaveText('Changed \u00b7 contract-v2.pdf \u00b7 2 pages \u00b7 PDF document');
    expect(seen.errors).toEqual([]);
  });
}

// Without the service worker, so the page itself loads the map (and the
// route above can hold it back), in every browser.
test.describe('reading a PDF, cancelled', () => {
  test.use({ serviceWorkers: 'block' });

  test('a PDF being read shows its progress and can be cancelled; the box keeps its text', async ({ page }) => {
    await page.goto('./');
    await page.locator('#text-a').fill('kept text\n');
    // Hold back the character map the Japanese text needs, so reading waits
    // on page 1 of 3 until it is cancelled: no race with a fast machine.
    await page.route('**/cmaps/**', () => {});
    const jp = { x: 72, y: 700, size: 12, text: '\u65e5\u672c\u8a9e', cjk: true };
    await open(page, 'a', pdfFile('slow.pdf', B.pdf([{ lines: [jp] }, { lines: [jp] }, { lines: [jp] }])));
    const reading = page.locator('#reading-a');
    await expect(reading.locator('.reading-text')).toHaveText('Reading slow.pdf: page 1 of 3');
    await reading.getByRole('button', { name: 'Cancel' }).click();
    await expect(reading).toBeHidden();
    await expect(page.locator('#status')).toHaveText('Reading slow.pdf was cancelled.');
    await expect(page.locator('#text-a')).toHaveValue('kept text\n');
    await expect(page.locator('#doc-a')).toBeHidden();
  });
});

test('refused PDFs keep the box: password, scanned pages', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('mine\n');
  for (const [name, bytes, why] of [
    ['locked.pdf', B.pdf([{ lines: [{ x: 72, y: 700, text: 'secret' }] }], { password: true }), 'locked.pdf is protected with a password. Remove the password, save it, and open it again.'],
    ['scan.pdf', B.pdf([{ image: true }]), 'scan.pdf has no text to compare; scanned pages aren\u2019t supported, so it was not opened.'],
  ]) {
    await open(page, 'a', pdfFile(name, bytes));
    await expect(page.locator('#status')).toHaveText(why);
    await expect(page.locator('#text-a')).toHaveValue('mine\n');
  }
});

test('from file://: Japanese text, its character maps loaded only then, no outside requests', async ({ page, browserName }) => {
  const seen = watch(page);
  await page.goto(FILE_URL);
  await open(page, 'a', pdfFile('japanese.pdf', B.pdf([{ lines: [{ x: 72, y: 700, size: 12, text: '\u65e5\u672c\u8a9e\u306e\u5951\u7d04\u66f8', cjk: true }] }])));
  await expect(page.locator('#doc-a .doc-card-title')).toHaveText('PDF document');
  expect(await page.evaluate(() => App.pdfReader())).toBe(browserName === 'chromium' ? 'blob-worker' : 'worker');
  // The maps came in as small scripts, one per map.
  const maps = await page.evaluate(() => [...document.scripts].map((s) => s.getAttribute('src') || '').filter((s) => s.includes('/cmaps/')));
  expect(maps.length).toBeGreaterThanOrEqual(1);
  expect(maps.length).toBeLessThanOrEqual(3);
  await page.locator('#doc-a').getByRole('button', { name: 'View extracted text' }).click();
  await expect(page.locator('#extracted-text')).toHaveValue('\u65e5\u672c\u8a9e\u306e\u5951\u7d04\u66f8\n');
  expect(seen.errors).toEqual([]);
  expect(seen.requests.filter((r) => !r.startsWith('file:') && !r.startsWith('blob:'))).toEqual([]);
});

test('Word and LibreOffice pages from their last layout carry a tooltip in the list of changes', async ({ page }) => {
  await page.goto('./');
  const doc = (word) => build.docx([{ p: 'Page one text.' }, { p: [{ rendered: true }, `Page two says ${word}.`] }]);
  await open(page, 'a', { name: 'a.docx', mimeType: 'application/octet-stream', buffer: doc('this') });
  await open(page, 'b', { name: 'b.docx', mimeType: 'application/octet-stream', buffer: doc('that') });
  await expect(page.locator('#doc-b')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const loc = page.locator('.change-item .change-loc');
  await expect(loc).toHaveText(['p.2']);
  await expect(loc).toHaveAttribute('title', 'Page as last laid out by Word');
  // OpenDocument: LibreOffice's soft page breaks.
  await page.getByRole('button', { name: 'New comparison' }).click();
  const odt = (word) => build.odt([{ p: 'Page one text.' }, { softBreak: true }, { p: `Page two says ${word}.` }]);
  await open(page, 'a', { name: 'a.odt', mimeType: 'application/octet-stream', buffer: odt('this') });
  await open(page, 'b', { name: 'b.odt', mimeType: 'application/octet-stream', buffer: odt('that') });
  await expect(page.locator('#doc-b')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(loc).toHaveText(['p.2']);
  await expect(loc).toHaveAttribute('title', 'Page as last laid out by LibreOffice');
});
