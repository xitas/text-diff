'use strict';
// Comparisons run in a Web Worker (or in slices on the page when no worker
// can start): progress, Cancel, newer-wins, and loading from file://.
const { test, expect } = require('@playwright/test');
const B = require('../helpers/bench-texts.js');
const { FILE_URL } = require('./helpers.js');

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
      await expect.poll(() => page.evaluate(() => App.runner())).toBe(name === 'worker' ? 'worker' : 'page');
    });

    test('a slow comparison shows progress, keeps the page responsive and finishes', async ({ page }) => {
      await load(page, SLOW.a, SLOW.b);
      await page.getByRole('button', { name: 'Compare' }).click();
      await expect(page.locator('#progress')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
      await expect(page.locator('#progress-text')).toHaveText(/^Comparing/);
      // The page keeps painting while the comparison runs. The frame in
      // which the result arrives (copying it from the worker and laying it
      // out) is measured on its own.
      const { gap, arrival } = await page.evaluate(async () => {
        let last = performance.now();
        let worst = 0;
        const t0 = last;
        for (;;) {
          await new Promise((r) => requestAnimationFrame(r));
          const t = performance.now();
          if (!App.busy()) return { gap: worst, arrival: t - last };
          worst = Math.max(worst, t - last);
          last = t;
          if (t - t0 > 30000) return { gap: worst, arrival: 0 };
        }
      });
      test.info().annotations.push({ type: 'perf', description: `longest gap ${gap.toFixed(0)} ms, result arrival ${arrival.toFixed(0)} ms` });
      // The worker never stalls the page; on the page, aligning stalls it
      // for at most its 400 ms budget plus one slice.
      expect(gap, 'longest pause between frames').toBeLessThan(name === 'worker' ? 200 : 800);
      expect(arrival, 'the frame that shows the result').toBeLessThan(1500);
      await expect(page.locator('#summary')).toHaveText(/changed/);
      await expect(page.locator('#progress')).toBeHidden();
    });

    test('Cancel stops the comparison and keeps the previous result', async ({ page }) => {
      await page.locator('#text-a').fill('one\n');
      await page.locator('#text-b').fill('two\n');
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      await load(page, SLOW.a, SLOW.b);
      await page.getByRole('button', { name: 'Compare' }).click();
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.locator('#progress')).toBeHidden();
      await expect(page.locator('#status')).toHaveText('Comparison cancelled.');
      expect(await page.evaluate(() => App.busy())).toBe(false);
      // A fresh comparison works after cancelling.
      await load(page, 'x\ny\n', 'x\nz\n');
      await page.getByRole('button', { name: 'Compare' }).click();
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      await expect.poll(() => page.evaluate(() => App.runner())).toBe(name === 'worker' ? 'worker' : 'page');
    });

    test('a newer comparison wins over an older one still running', async ({ page }) => {
      await load(page, SLOW.a, SLOW.b);
      await page.getByRole('button', { name: 'Compare' }).click();
      await load(page, 'alpha\nbeta\n', 'alpha\ngamma\n');
      await page.getByRole('button', { name: 'Compare' }).click();
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      // Give the slow job time to finish; its result must not appear.
      await page.waitForFunction(() => !App.busy());
      await page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      // A large newer comparison also replaces a large older one.
      const big = B.code10k();
      await load(page, SLOW.a, SLOW.b);
      await page.getByRole('button', { name: 'Compare' }).click();
      await load(page, big.a, big.b);
      await page.getByRole('button', { name: 'Compare' }).click();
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

test('from file://, a worker runs: the file worker, or in Chromium a Blob worker', async ({ page, browserName }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(FILE_URL);
  // Chromium refuses worker scripts from file://, so it builds the worker
  // from a Blob URL instead; Firefox loads the worker script. Neither falls
  // back to the page.
  await expect.poll(() => page.evaluate(() => App.runner())).toBe(browserName === 'chromium' ? 'blob-worker' : 'worker');
  const big = B.code10k();
  await load(page, big.a, big.b);
  await page.getByRole('button', { name: 'Compare' }).click();
  await page.waitForFunction(() => !App.busy());
  await expect(page.locator('#summary')).toHaveText(/changed/);
  expect(errors).toEqual([]);
});
