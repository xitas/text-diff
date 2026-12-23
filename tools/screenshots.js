'use strict';
// Screenshots of the page in both themes at desktop and phone width, taken
// in Playwright's own Chromium (never the screen). Saved to screenshots/.
//
//   node tools/screenshots.js

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { createServer, BASE } = require('./serve.js');

const OUT = path.join(__dirname, '..', 'screenshots');
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const browser = await chromium.launch();
  try {
    for (const theme of ['dark', 'light']) {
      for (const [size, viewport] of Object.entries(SIZES)) {
        const context = await browser.newContext({ viewport, deviceScaleFactor: size === 'phone' ? 2 : 1, reducedMotion: 'reduce' });
        const page = await context.newPage();
        await page.addInitScript((t) => localStorage.setItem('text-diff.theme', t), theme);
        await page.goto(url);
        await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
        await page.evaluate(() => document.fonts.ready);
        const file = path.join(OUT, `${theme}-${size}.png`);
        await page.screenshot({ path: file, fullPage: true });
        console.log(path.relative(process.cwd(), file));
        await context.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
