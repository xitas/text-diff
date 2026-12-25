'use strict';
// Comparisons run in a Web Worker (or in slices on the page when no worker
// can start): Cancel, newer-wins, and loading from file://. (Progress and
// the page staying responsive during a slow comparison are checked in
// test:slow, in tests/slow/worker-browser.test.js.)
const { test, expect } = require('@playwright/test');
const B = require('../helpers/bench-texts.js');
const { FILE_URL, compareNow } = require('./helpers.js');

test.describe.configure({ timeout: 60000 });

// A pair slow enough to show progress: every one of 30,000 lines changes a
// little, so nothing is quick to align and every line has word details.
const lines = (f) => Array.from({ length: 30000 }, (_, i) => `item ${i} has value ${f(i)}`).join('\n') + '\n';
const SLOW = { a: lines((i) => i * 7), b: lines((i) => i * 7 + 1) };

async function load(page, a, b) {
  await page.evaluate(([x, y]) => { App.setText('a', x); App.setText('b', y); }, [a, b]);
}

for (const [name, setup] of [['worker', null], ['page fallback', () => { delete window.Worker; }]]) {
  test.describe(`with the ${name}`, () => {
    test.beforeEach(async ({ page }) => {
      if (setup) await page.addInitScript(setup);
      await page.goto('./');
      await expect.poll(() => page.evaluate(() => App.runner())).toBe(name === 'worker' ? 'blob-worker' : 'page');
    });

    test('Cancel stops the comparison and keeps the previous result', async ({ page }) => {
      await page.locator('#text-a').fill('one\n');
      await page.locator('#text-b').fill('two\n');
      await compareNow(page);
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      await load(page, SLOW.a, SLOW.b);
      await compareNow(page);
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.locator('#progress')).toBeHidden();
      await expect(page.locator('#status')).toHaveText('Comparison cancelled.');
      expect(await page.evaluate(() => App.busy())).toBe(false);
      // A fresh comparison works after cancelling.
      await load(page, 'x\ny\n', 'x\nz\n');
      await compareNow(page);
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      await expect.poll(() => page.evaluate(() => App.runner())).toBe(name === 'worker' ? 'blob-worker' : 'page');
    });

    test('a newer comparison wins over an older one still running', async ({ page }) => {
      await load(page, SLOW.a, SLOW.b);
      await compareNow(page);
      await load(page, 'alpha\nbeta\n', 'alpha\ngamma\n');
      await compareNow(page);
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      // Give the slow job time to finish; its result must not appear.
      await page.waitForFunction(() => !App.busy());
      await page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      // A large newer comparison also replaces a large older one.
      const big = B.code10k();
      await load(page, SLOW.a, SLOW.b);
      await compareNow(page);
      await load(page, big.a, big.b);
      await compareNow(page);
      await page.waitForFunction(() => !App.busy());
      await expect(page.locator('#summary')).toHaveText(/changed/);
      expect(await page.evaluate(() => App.state().result.ops.length)).toBeLessThan(20000);
    });
  });
}

test('small texts are compared at once, without the worker', async ({ page }) => {
  await page.goto('./');
  await load(page, 'a\nb\n', 'a\nc\n');
  const before = await page.evaluate(() => { document.getElementById('compare').click(); return document.getElementById('summary').textContent; });
  expect(before).toBe('1 added \u00b7 1 removed');
});

test('from file://, a Blob worker runs, as when served', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(FILE_URL);
  // Chromium refuses worker scripts from file://, so it builds the worker
  // from a Blob URL instead; Firefox loads the worker script. Neither falls
  // back to the page.
  await expect.poll(() => page.evaluate(() => App.runner())).toBe('blob-worker');
  const big = B.code10k();
  await load(page, big.a, big.b);
  await compareNow(page);
  await page.waitForFunction(() => !App.busy());
  await expect(page.locator('#summary')).toHaveText(/changed/);
  expect(errors).toEqual([]);
});
