'use strict';
// Writes the Urdu PDF fixtures to tests/fixtures/documents with
// Playwright's own Chromium (never the user's browser): the same text laid
// out twice (as a check that layout doesn't change what is read), and a
// copy with one word changed. Chromium's PDFs carry a creation date and
// depend on the fonts installed, so these files are made once and
// committed, not remade by the tests.
//
//   node tools/make-pdf-fixtures.js

const path = require('node:path');
const { chromium } = require('@playwright/test');
const { URDU } = require('../tests/helpers/doc-samples.js');

const OUT = path.join(__dirname, '..', 'tests', 'fixtures', 'documents');

function html(paras, size) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!DOCTYPE html><html lang="ur" dir="rtl"><head><meta charset="utf-8"><style>
body { font-family: "Segoe UI", "Noto Naskh Arabic", Arial, sans-serif; font-size: ${size}px; line-height: 1.6; }
h1 { font-size: ${size * 1.6}px; }
</style></head><body><h1>${esc(paras[0])}</h1>${paras.slice(1).map((p) => `<p>${esc(p)}</p>`).join('')}</body></html>`;
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, paras, size, margin] of [
    ['urdu-v1.pdf', URDU.v1, 16, '20mm'],
    ['urdu-v1-copy.pdf', URDU.v1, 15, '30mm'],
    ['urdu-v2.pdf', URDU.v2, 16, '20mm'],
  ]) {
    await page.setContent(html(paras, size));
    await page.pdf({ path: path.join(OUT, name), format: 'A4', margin: { top: margin, bottom: margin, left: margin, right: margin } });
    console.log(name);
  }
  await browser.close();
})();
