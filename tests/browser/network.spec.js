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

test('workers: the Blob worker is used, and the page\u2019s policy stops its requests', async ({ page, context, baseURL }) => {
  const requests = [];
  context.on('request', (r) => requests.push(r.url()));
  await page.goto('./');
  // Comparing and PDF reading both use a Blob worker, which inherits the
  // page's policy (connect-src 'none').
  await expect.poll(() => page.evaluate(() => App.runner())).toBe('blob-worker');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open file for the original text' }).click();
  await (await chooser).setFiles({ name: 'terms.pdf', mimeType: 'application/pdf', buffer: B.pdf([{ lines: [{ x: 72, y: 700, text: 'Payment terms.' }] }]) });
  await expect(page.locator('#doc-a')).toBeVisible();
  expect(await page.evaluate(() => App.pdfReader())).toBe('blob-worker');
  // A Blob worker made the same way tries to reach the server: blocked.
  const probe = `${baseURL}index.html?probe=blocked`;
  const outcome = await page.evaluate((url) => new Promise((resolve) => {
    const src = `
      const report = [];
      self.addEventListener('securitypolicyviolation', (e) => report.push('csp:' + e.effectiveDirective));
      // The violation event can come a little after the failed fetch
      // (Firefox): wait for it, at most a second.
      const seen = () => report.some((x) => x.startsWith('csp:'));
      const wait = () => new Promise((r) => { const t0 = Date.now(); (function poll() { if (seen() || Date.now() - t0 > 1000) r(); else setTimeout(poll, 10); })(); });
      fetch(${JSON.stringify(url)}).then(() => report.push('fetch:allowed'), () => report.push('fetch:blocked'))
        .then(wait)
        .then(() => self.postMessage(report));`;
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    w.onmessage = (e) => { resolve(e.data); w.terminate(); };
  }), probe);
  expect(outcome).toContain('fetch:blocked');
  expect(outcome).toContain('csp:connect-src');
  expect(requests).not.toContain(probe);
});

test('when Blob workers can\u2019t start, the file worker takes over, locked away from the network', async ({ page }) => {
  await page.addInitScript(() => { URL.createObjectURL = () => { throw new Error('no blobs here'); }; });
  await page.goto('./');
  await expect.poll(() => page.evaluate(() => App.runner())).toBe('worker');
  await page.locator('#text-a').fill('one\ntwo\n');
  await page.locator('#text-b').fill('one\nthree\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
});
