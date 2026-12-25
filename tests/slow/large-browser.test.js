'use strict';
// A 100,000-line file in a real page (Chromium and Firefox): the first
// result in time, smooth scrolling with only nearby rows drawn, line
// numbers right at the very end, navigation to the last change, and large
// folds opening in place. It needs the big input, so it lives here, not in
// the browser suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('@playwright/test');
const { createServer, BASE } = require('../../tools/serve.js');
const B = require('../helpers/bench-texts.js');
const { timeToFirstResult, scrollSmoothness } = require('../helpers/perf-page.js');

for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]]) {
  test(`a 100,000-line file in ${name}: first result, smooth scrolling and working rows`, { timeout: 120000 }, async (t) => {
    const server = createServer();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(`http://127.0.0.1:${server.address().port}${BASE}`);
      const { a, b } = B.large100k();
      const first = await timeToFirstResult(page, a, b);
      const scroll = await scrollSmoothness(page);
      t.diagnostic(`first result ${first.toFixed(0)} ms, scroll ${JSON.stringify(scroll)}`);
      assert.ok(first < 5000, `first result ${first} ms`);
      assert.ok(scroll.live < 200, 'only rows near the screen exist');
      assert.ok(scroll.p95 < 100, `scrolling frame time ${scroll.p95} ms`);
      // Line numbers are right at the very end.
      await page.locator('#diff').evaluate((v) => { v.scrollTop = v.scrollHeight; });
      await page.waitForFunction(() => {
        const rows = document.querySelectorAll('#diff .row');
        const num = rows.length && rows[rows.length - 1].querySelector('.cell-left .num');
        return !!num && /^(99\d{3}|100\d{3})$/.test(num.textContent);
      });
      // Navigation reaches the last change and outlines it.
      await page.locator('#diff').focus();
      await page.keyboard.press('Alt+ArrowUp');
      await page.waitForFunction(() => /^(\d+) of \1$/.test(document.getElementById('position').textContent));
      await page.waitForFunction(() => {
        const box = document.querySelector('.current-box');
        const view = document.getElementById('diff').getBoundingClientRect();
        if (!box || box.hidden) return false;
        const r = box.getBoundingClientRect();
        return r.bottom > view.top && r.top < view.bottom;
      });
      // Changes only: folds with large counts open in place.
      await page.locator('label:has(input[name="view"][value="changes"]) span').click();
      await page.waitForFunction(() => /^\u22ef [\d,]+ unchanged lines$/.test((document.querySelector('#diff .fold-label') || {}).textContent || ''));
      const hidden = Number((await page.locator('#diff .fold-label').first().textContent()).replace(/,/g, '').match(/\d+/)[0]);
      assert.ok(hidden > 1000, `a fold hides ${hidden} lines`);
      const rowsBefore = await page.evaluate(() => App.state().layout.rows.length);
      await page.locator('#diff .fold').first().click();
      await page.waitForFunction((n) => App.state().layout.rows.length > n, rowsBefore);
      assert.ok(await page.locator('#diff .row').first().isVisible());
    } finally {
      await browser.close();
      server.close();
    }
  });
}
