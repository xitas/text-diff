'use strict';
// Export report: a self-contained HTML file. Opened in the browser, it
// shows the counts and the changes, shows hostile text as text, and loads
// nothing.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const { openMenu } = require('./helpers.js');

async function exportReport(page, scope, file) {
  await openMenu(page);
  await page.getByRole('button', { name: 'Export report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export report' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(scope).check();
  const wait = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  const d = await wait;
  await d.saveAs(file);
  return d.suggestedFilename();
}

test('export a report, open it: counts, escaped text, no requests', async ({ page, context }, info) => {
  await page.goto('./');
  const evil = '<script>document.title="pwned"</script><img src=x onerror="document.title=1">';
  await page.locator('#text-a').fill(`${evil}\nshared line\nthe quick fox\nold only\n`);
  await page.locator('#text-b').fill(`${evil} edited\nshared line\nthe slow fox\n`);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
  const counts = await page.locator('#counters span').allTextContents();
  const file = info.outputPath('report.html');
  expect(await exportReport(page, 'Changes only, with 3 lines of context', file)).toBe('comparison-report.html');
  // Open the file itself, as someone receiving it would.
  const report = await context.newPage();
  const requests = [];
  const errors = [];
  report.on('request', (r) => requests.push(r.url()));
  report.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await report.goto(pathToFileURL(file).href);
  await expect(report.locator('h1')).toHaveText('Comparison of the original text and the changed text');
  expect((await report.locator('.counts > span').allTextContents()).map((t) => t.replace(/ \(.*\)$/, ''))).toEqual(counts);
  await expect(report.locator('del').first()).toBeVisible();
  // The script is text: shown, never run, no image made.
  await expect(report.locator('main')).toContainText('<script>document.title="pwned"</script>');
  expect(await report.title()).toBe('Comparison of the original text and the changed text');
  expect(await report.locator('script, img').count()).toBe(0);
  expect(requests.filter((u) => !u.startsWith('file:'))).toEqual([]);
  expect(errors).toEqual([]);
  // Its own policy forbids loading anything.
  expect(await report.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("default-src 'none'");
  await expect(page.locator('#status')).toHaveText('Report downloaded as comparison-report.html.');
});

test('documents export as Redline, full text', async ({ page, context }, info) => {
  await page.goto('./');
  const DIR = path.join(__dirname, '..', 'fixtures', 'documents');
  for (const [side, name] of [['a', 'contract-v1.docx'], ['b', 'contract-v2.docx']]) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
    await (await chooser).setFiles(path.join(DIR, name));
    await expect(page.locator(`#doc-${side}`)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const file = info.outputPath('doc-report.html');
  expect(await exportReport(page, 'Full text', file)).toBe('contract-v2-report.html');
  const report = await context.newPage();
  await report.goto(pathToFileURL(file).href);
  await expect(report.locator('.redline .h1')).toHaveText('Master services agreement');
  await expect(report.locator('.box.added')).toContainText('Monthly security reports');
  await expect(report.locator('.cell-label').first()).toHaveText('Table, row 1, cell 1');
  await expect(report.locator('p.fold')).toHaveCount(0);
});
