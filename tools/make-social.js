'use strict';
// Makes the 1280 x 640 social preview image (docs/images/social-preview.png,
// uploaded in the repository's settings on GitHub): the mark, the name, one
// line on what it does, and a small redline, in the app's own colors.
// Drawn by Playwright's own Chromium.
//
//   node tools/make-social.js

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'images', 'social-preview.png');

// The mark from the source SVG, as the header shows it in the dark theme.
function mark() {
  const svg = fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'icon.svg'), 'utf8');
  return svg.replace(/<!--[\s\S]*?-->/, '').replace('fill="#222222"', 'fill="#e8e8e8"').replace('stroke="#f2f2f2"', 'stroke="#1c1c1c"');
}

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body { margin: 0; width: 1280px; height: 640px; background: #1c1c1c; color: #e8e8e8;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif; display: flex; align-items: center; }
  .wrap { padding: 0 96px; width: 100%; box-sizing: border-box; }
  .brand { display: flex; align-items: center; gap: 28px; }
  .brand svg { width: 112px; height: 112px; }
  h1 { margin: 0; font-size: 92px; font-weight: 700; letter-spacing: -1px; }
  p.tag { margin: 28px 0 44px; font-size: 34px; color: #ababab; }
  .sample { background: #272727; border-radius: 18px; padding: 28px 34px; font-size: 30px; line-height: 1.5; }
  del { background: #6a3131; color: inherit; text-decoration: line-through; border-radius: 4px; padding: 0 4px; }
  ins { background: #2c5636; color: inherit; text-decoration: underline; border-radius: 4px; padding: 0 4px; }
  .sign { font-weight: 700; margin-right: 14px; }
  .minus { color: #f0b3b3; } .plus { color: #a6dcb0; }
</style></head><body><div class="wrap">
  <div class="brand">${mark()}<h1>Text Diff</h1></div>
  <p class="tag">Compare texts, Word, OpenDocument and PDF files \u2014 nothing leaves your device.</p>
  <div class="sample">The Client shall pay each invoice within <del>thirty</del> <ins>forty-five</ins> days.<br>
    <span class="sign minus">\u2212</span>Either party may end this agreement with notice.<br>
    <span class="sign plus">+</span>Monthly security reports are included.</div>
</div></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: OUT });
  await browser.close();
  console.log(`${path.relative(ROOT, OUT)}  ${fs.statSync(OUT).size} bytes`);
})();
