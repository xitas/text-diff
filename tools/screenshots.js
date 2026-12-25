'use strict';
// Screenshots in both themes at desktop and phone width, taken in
// Playwright's own Chromium (never the screen). Saved to screenshots/.
//
//   node tools/screenshots.js [redesign | documents | tools | pwa | views | files] [outDir]
//
//   node tools/screenshots.js

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { createServer, BASE } = require('./serve.js');
const { SAMPLE } = require('../tests/helpers/sample.js');

const OUT = path.join(__dirname, '..', 'screenshots');
const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

// Scenarios: 'views' (each view with a mix of changes) or 'files' (two
// opened files: an encoding note, invisible differences, Show whitespace).
const SCENARIO = process.argv[2] || 'redesign';
const OUT_DIR = process.argv[3] ? path.resolve(process.argv[3]) : null;

// A Windows-1252 file with CRLF endings and a no-break space, against a
// UTF-8 file with a byte order mark, a Cyrillic look-alike and a typo fix.
const FILE_A = Buffer.concat([
  Buffer.from('Order 1042\r\nCustomer: M\xfcller GmbH\r\nItems: 3\xa0boxes\r\nStatus: recieved \r\nNote: paypal\r\n', 'latin1'),
]);
const FILE_B = Buffer.concat([
  Buffer.from([0xef, 0xbb, 0xbf]),
  Buffer.from('Order 1042\nCustomer: M\u00fcller GmbH\nItems: 3 boxes\nStatus: received\nNote: p\u0430yp\u0430l\n', 'utf8'),
]);

async function views(page, view) {
  await page.evaluate(([a, b]) => { App.setText('a', a); App.setText('b', b); App.compare(); }, [SAMPLE.a, SAMPLE.b]);
  await page.getByRole('button', { name: 'Next change' }).click();
  await page.getByRole('button', { name: 'Next change' }).click();
  return view;
}

async function files(page) {
  await page.locator('#file-a').setInputFiles({ name: 'order-old.txt', mimeType: 'text/plain', buffer: FILE_A });
  await page.locator('#file-b').setInputFiles({ name: 'order-new.txt', mimeType: 'text/plain', buffer: FILE_B });
  await page.waitForFunction(() => document.getElementById('text-b').value !== '');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('summary').textContent !== '');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByLabel('Show whitespace').check();
  await page.keyboard.press('Escape');
  return 'files';
}

// The redesign: start screen, results side by side, Redline, and phone.
const SHOTS = [
  ['start', 'desktop', null],
  ['results', 'desktop', 'split'],
  ['redline', 'desktop', 'redline'],
  ['phone-start', 'phone', null],
  ['phone-results', 'phone', 'split'],
];

async function redesign(browser, url, out) {
  for (const theme of ['dark', 'light']) {
    for (const [label, size, view] of SHOTS) {
      const context = await browser.newContext({ viewport: size === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 860 },
        deviceScaleFactor: size === 'phone' ? 2 : 1, reducedMotion: 'reduce' });
      const page = await context.newPage();
      await page.addInitScript(([t, v]) => {
        localStorage.setItem('text-diff.theme', t);
        localStorage.setItem('text-diff.settings', JSON.stringify({ view: v || 'split' }));
      }, [theme, view]);
      await page.goto(url);
      await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      if (view) {
        await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
        await page.getByRole('button', { name: 'Compare', exact: true }).click();
        await page.waitForFunction(() => !App.busy() && document.querySelector('#diff .row'));
        if (view !== 'redline') await page.getByRole('button', { name: 'Next change' }).click();
      }
      await page.evaluate(() => document.fonts.ready);
      // Moving to a change may scroll the page itself; show it from the top.
      await page.evaluate(() => window.scrollTo(0, 0));
      const file = path.join(out, `${label}-${theme}.png`);
      await page.screenshot({ path: file });
      console.log(path.relative(process.cwd(), file));
      await context.close();
    }
  }
}

// Documents: two Word files in the Document layout (dark and light,
// desktop and phone, with the phone's Changes sheet), and two Urdu PDFs.
const DOCS = path.join(__dirname, '..', 'tests', 'fixtures', 'documents');
const DOC_SHOTS = [
  ['document', 'desktop', ['contract-v1.docx', 'contract-v2.docx'], false],
  ['document-phone', 'phone', ['contract-v1.docx', 'contract-v2.docx'], false],
  ['document-phone-sheet', 'phone', ['contract-v1.docx', 'contract-v2.docx'], true],
  ['document-rtl', 'desktop', ['urdu-v1.pdf', 'urdu-v2.pdf'], false],
];

async function documents(browser, url, out) {
  for (const theme of ['dark', 'light']) {
    for (const [label, size, names, sheet] of DOC_SHOTS) {
      if (label === 'document-rtl' && theme === 'light') continue;
      const context = await browser.newContext({ viewport: size === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 860 },
        deviceScaleFactor: size === 'phone' ? 2 : 1, reducedMotion: 'reduce' });
      const page = await context.newPage();
      await page.addInitScript((t) => localStorage.setItem('text-diff.theme', t), theme);
      await page.goto(url);
      await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      for (const [i, name] of names.entries()) {
        const side = i ? 'b' : 'a';
        await page.locator(`#file-${side}`).setInputFiles(path.join(DOCS, name));
        await page.waitForFunction((s) => !document.getElementById(`doc-${s}`).hidden, side);
      }
      await page.getByRole('button', { name: 'Compare', exact: true }).click();
      await page.waitForFunction(() => !App.busy() && document.querySelector('#diff .row'));
      await page.getByRole('button', { name: 'Next change' }).click();
      if (names.length && /contract/.test(names[0])) await page.getByRole('button', { name: 'Next change' }).click();
      if (sheet) await page.locator('#sheet-open').click();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      const file = path.join(out, `${label}-${theme}.png`);
      await page.screenshot({ path: file });
      console.log(path.relative(process.cwd(), file));
      await context.close();
    }
  }
}

// Merging, the share note, an exported report (opened) and the list of
// shortcuts, in both themes, from the example texts.
async function tools(browser, url, out) {
  for (const theme of ['dark', 'light']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce', acceptDownloads: true });
    await context.addInitScript((t) => localStorage.setItem('text-diff.theme', t), theme);
    const page = await context.newPage();
    const shot = async (p, label) => {
      await p.evaluate(() => document.fonts.ready);
      const file = path.join(out, `${label}-${theme}.png`);
      await p.screenshot({ path: file });
      console.log(path.relative(process.cwd(), file));
    };
    const start = async () => {
      await page.goto(url);
      await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
      await page.getByRole('button', { name: 'Compare', exact: true }).click();
      await page.waitForFunction(() => !App.busy() && document.querySelector('#diff .row'));
    };
    await start();
    await page.locator('#diff').focus();
    await page.keyboard.press('m');
    await page.locator('.merge-choice[data-change="0"][data-choice="b"]').click();
    await page.locator('.merge-choice[data-change="1"][data-choice="both"]').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(0, 0);
    await shot(page, 'merge');
    await start();
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('button', { name: 'Copy share link' }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'share-note');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.keyboard.press('Shift+Slash');
    await shot(page, 'shortcuts');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('button', { name: 'Export report' }).click();
    const wait = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const file = path.join(out, `report-${theme}.html`);
    await (await wait).saveAs(file);
    const report = await context.newPage();
    await report.goto(require('node:url').pathToFileURL(file).href);
    await shot(report, 'report');
    fs.rmSync(file);
    await context.close();
  }
}

// The installable app: the update bar (a real new version, through the
// local server's test hook), the menu with Install app (headless browsers
// never offer installing, so a stand-in event shows the item) and PDF
// reading offline, and the icon at 16, 32, 180 and 512 px in one image.
async function pwa(browser, url, out) {
  for (const theme of ['dark', 'light']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
    await context.addInitScript((t) => localStorage.setItem('text-diff.theme', t), theme);
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
    await context.addCookies([{ name: 'text-diff-test-sw', value: 'r2', url }]);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.locator('#update-bar').waitFor({ state: 'visible' });
    await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await page.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => {}; window.dispatchEvent(e); });
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready);
    const file = path.join(out, `install-update-${theme}.png`);
    await page.screenshot({ path: file });
    console.log(path.relative(process.cwd(), file));
    await context.close();
  }
  // The icon at each size, on a light and on a dark page.
  const icons = path.join(__dirname, '..', 'assets', 'icons');
  const data = (f, type) => `data:${type};base64,${fs.readFileSync(path.join(icons, f)).toString('base64')}`;
  const row = (scheme) => `<div class="row ${scheme}">${[
    [data('favicon.svg', 'image/svg+xml'), 16, '16 (favicon.svg)'], [data('favicon-32.png', 'image/png'), 32, '32'],
    [data('apple-touch-icon.png', 'image/png'), 180, '180 (Apple)'], [data('icon-512.png', 'image/png'), 512, '512'],
    [data('icon-maskable-512.png', 'image/png'), 512, '512 maskable'],
  ].map(([src, size, label]) => `<figure><img src="${src}" width="${size}" height="${size}" alt=""><figcaption>${label}</figcaption></figure>`).join('')}</div>`;
  for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1500, height: 620 }, colorScheme: scheme });
    const page = await context.newPage();
    await page.setContent(`<!DOCTYPE html><style>body{margin:0}.row{display:flex;align-items:flex-end;gap:32px;padding:24px;font:13px system-ui}
      .light{background:#f2f2f2;color:#222}.dark{background:#1c1c1c;color:#e8e8e8}figure{margin:0;text-align:center}img{display:block;margin:0 auto 8px}</style>${row(scheme)}`);
    const file = path.join(out, `icon-sizes-${scheme}.png`);
    await page.locator('.row').screenshot({ path: file });
    console.log(path.relative(process.cwd(), file));
    await context.close();
  }
}

(async () => {
  const out = OUT_DIR || OUT;
  fs.mkdirSync(out, { recursive: true });
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const browser = await chromium.launch();
  try {
    if (SCENARIO === 'redesign') { await redesign(browser, url, out); await documents(browser, url, out); await tools(browser, url, out); await pwa(browser, url, out); return; }
    if (SCENARIO === 'tools') { await tools(browser, url, out); return; }
    if (SCENARIO === 'pwa') { await pwa(browser, url, out); return; }
    if (SCENARIO === 'documents') { await documents(browser, url, out); return; }
    for (const theme of ['dark', 'light']) {
      for (const [size, viewport] of Object.entries(SIZES)) {
        for (const view of SCENARIO === 'files' ? ['split'] : ['split', 'inline', 'changes']) {
          const context = await browser.newContext({ viewport, deviceScaleFactor: size === 'phone' ? 2 : 1, reducedMotion: 'reduce' });
          const page = await context.newPage();
          await page.addInitScript(([t, v]) => {
            localStorage.setItem('text-diff.theme', t);
            localStorage.setItem('text-diff.settings', JSON.stringify({ view: v }));
          }, [theme, view]);
          await page.goto(url);
          await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
          const label = SCENARIO === 'files' ? await files(page) : await views(page, view);
          await page.evaluate(() => document.fonts.ready);
          // Files: the inputs with their notes, and the results.
          const target = SCENARIO === 'files' ? page.locator('#main') : page.locator('#results');
          await target.evaluate((e) => e.scrollIntoView());
          const file = path.join(OUT, `${label}-${theme}-${size}.png`);
          await target.screenshot({ path: file });
          console.log(path.relative(process.cwd(), file));
          await context.close();
        }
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
