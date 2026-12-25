'use strict';
// A slow comparison in a real page (Chromium and Firefox, in the Blob worker
// and on the page): progress shows, the page keeps painting, and the result
// arrives. It needs a big input (30,000 changed lines), so it lives here,
// not in the browser suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('@playwright/test');
const { createServer, BASE } = require('../../tools/serve.js');

const lines = (f) => Array.from({ length: 30000 }, (_, i) => `item ${i} has value ${f(i)}`).join('\n') + '\n';
const SLOW = { a: lines((i) => i * 7), b: lines((i) => i * 7 + 1) };

for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]]) {
  for (const [mode, setup] of [['blob-worker', null], ['page', () => { delete window.Worker; }]]) {
    test(`a slow comparison in ${name} (${mode}): progress, a responsive page, a result`, { timeout: 120000 }, async (t) => {
      const server = createServer();
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const browser = await engine.launch();
      try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        if (setup) await context.addInitScript(setup);
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${server.address().port}${BASE}`);
        await page.waitForFunction((m) => App.runner() === m, mode);
        await page.evaluate(([x, y]) => { App.setText('a', x); App.setText('b', y); }, [SLOW.a, SLOW.b]);
        await page.locator('#compare').click();
        await page.locator('#progress').waitFor({ state: 'visible' });
        assert.match(await page.locator('#progress-text').textContent(), /^Comparing/);
        assert.ok(await page.getByRole('button', { name: 'Cancel' }).isVisible());
        // The page keeps painting while the comparison runs. The frame in
        // which the result arrives (copying it and laying it out) is
        // measured on its own.
        const { gap, arrival } = await page.evaluate(async () => {
          let last = performance.now();
          let worst = 0;
          const t0 = last;
          for (;;) {
            await new Promise((r) => requestAnimationFrame(r));
            const now = performance.now();
            if (!App.busy()) return { gap: worst, arrival: now - last };
            worst = Math.max(worst, now - last);
            last = now;
            if (now - t0 > 30000) return { gap: worst, arrival: 0 };
          }
        });
        t.diagnostic(`longest gap ${gap.toFixed(0)} ms, result arrival ${arrival.toFixed(0)} ms`);
        // A worker never stalls the page; on the page, aligning stalls it for
        // at most its 400 ms budget plus one slice.
        assert.ok(gap < (mode === 'page' ? 800 : 200), `longest pause between frames ${gap} ms`);
        assert.ok(arrival < 1500, `the frame that shows the result ${arrival} ms`);
        await page.waitForFunction(() => /changed/.test(document.getElementById('summary').textContent));
        assert.ok(await page.locator('#progress').isHidden());
      } finally {
        await browser.close();
        server.close();
      }
    });
  }
}
