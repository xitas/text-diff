'use strict';
// No request ever leaves the page: the app, a text comparison, a Word file,
// a PDF and an exported report, with every request the browser makes for
// any page or worker of the context recorded.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { openMenu } = require('./helpers.js');
const B = require('../helpers/pdf-build.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');

async function open(page, side, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(file);
  await expect(page.locator(`#doc-${side}`)).toBeVisible();
}

test('text, a Word file, a PDF and a report: no request outside the app\u2019s own files', async ({ page, context, baseURL }) => {
  const requests = [];
  context.on('request', (r) => requests.push(r.url()));
  await page.goto('./');
  await page.locator('#text-a').fill('one\ntwo\n');
  await page.locator('#text-b').fill('one\nthree\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  await page.getByRole('button', { name: 'New comparison' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await open(page, 'a', path.join(DIR, 'contract-v1.docx'));
  await open(page, 'b', { name: 'terms.pdf', mimeType: 'application/pdf', buffer: B.document([{ h: 'Master services agreement' }, { p: 'Some text.' }]) });
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
  await openMenu(page);
  await page.getByRole('button', { name: 'Export report' }).click();
  const wait = page.waitForEvent('download');
  await page.getByRole('dialog', { name: 'Export report' }).getByRole('button', { name: 'Export' }).click();
  await wait;
  const outside = requests.filter((u) => !u.startsWith(baseURL) && !u.startsWith('blob:') && !u.startsWith('data:'));
  expect(outside).toEqual([]);
  // And the app's own requests are only its files: no queries, no data.
  for (const u of requests.filter((x) => x.startsWith(baseURL))) expect(new URL(u).search).toBe('');
  expect(requests.length).toBeGreaterThan(10);
});
