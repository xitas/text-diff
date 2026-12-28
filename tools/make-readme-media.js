#!/usr/bin/env node
'use strict';
/*
 * Takes the README's pictures in Playwright's own Chromium, from the page
 * over the local server:
 *
 *     node tools/make-readme-media.js        (or: npm run readme-media)
 *
 *   media/hero-light.png, media/hero-dark.png           the example, side by side
 *   media/document-light.png, media/document-dark.png   two Word files, Document layout
 *   media/phone-light.png, media/phone-dark.png         the example on a phone
 *   media/demo.gif   Try an example → Compare → step through changes →
 *                    Redline → open two Word files → Document layout →
 *                    Export report
 *
 * Deterministic: fixed texts and files, a fixed date, time zone and locale,
 * reduced motion, no service worker, and the "Compared in … ms" timing
 * always shows 8 ms.
 * The files are committed. They are for the README only: the service
 * worker doesn't keep them (SwCore lists only what the app loads).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const png = require('./png.js');
const gif = require('./gif.js');
const { createServer, BASE } = require('./serve.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'media');
const DOCS = path.join(ROOT, 'tests', 'fixtures', 'documents');
const WORD = [path.join(DOCS, 'contract-v1.docx'), path.join(DOCS, 'contract-v2.docx')];
const DATE = new Date('2026-12-25T10:00:00Z');

/* A pointer that follows the mouse, since screenshots don't show the real one. */
function addPointer() {
  const make = () => {
    const p = document.createElement('div');
    p.id = '__pointer';
    p.style.cssText = 'position:fixed;left:-40px;top:-40px;width:22px;height:30px;z-index:2147483647;pointer-events:none;';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '30');
    svg.setAttribute('viewBox', '0 0 22 30');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    arrow.setAttribute('d', 'M2 2v22l6-6 4 9 4-2-4-9h8z');
    arrow.setAttribute('fill', '#1f1f1f');
    arrow.setAttribute('stroke', '#fafafa');
    arrow.setAttribute('stroke-width', '2');
    arrow.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(arrow);
    p.appendChild(svg);
    document.body.appendChild(p);
    addEventListener('mousemove', (e) => { p.style.left = e.clientX - 2 + 'px'; p.style.top = e.clientY - 2 + 'px'; }, true);
  };
  if (document.body) make(); else addEventListener('DOMContentLoaded', make);
}

/* The comparison's timing changes from run to run: always show 8 ms. */
function steadyTiming() {
  new MutationObserver(() => {
    const el = document.getElementById('compared-in');
    if (el && /\d+ ms/.test(el.textContent) && !el.textContent.includes(' 8 ms')) el.textContent = el.textContent.replace(/\d+ ms/, '8 ms');
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

async function newPage(browser, url, options) {
  const context = await browser.newContext(Object.assign({ reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: true, locale: 'en-US', timezoneId: 'UTC' }, options));
  const page = await context.newPage();
  await page.clock.setFixedTime(DATE);
  await page.addInitScript(steadyTiming);
  await page.goto(url);
  await page.waitForFunction(() => window.App && document.documentElement.dataset.theme);
  return { context, page };
}

const settled = (page) => page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((a) => a.finished));
  if (document.activeElement) document.activeElement.blur();
  window.scrollTo(0, 0);
});

const compared = (page) => page.waitForFunction(() => !App.busy() && document.querySelector('#diff .row') && document.getElementById('summary').textContent);

async function example(page) {
  await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await compared(page);
}

async function openWord(page) {
  for (const [i, file] of WORD.entries()) {
    const side = i ? 'b' : 'a';
    await page.locator(`#file-${side}`).setInputFiles(file);
    await page.waitForFunction((s) => !document.getElementById(`doc-${s}`).hidden, side);
  }
}

async function stills(browser, url) {
  for (const theme of ['light', 'dark']) {
    const shoot = async (name, viewport, scale, steps) => {
      const { context, page } = await newPage(browser, url, { viewport, deviceScaleFactor: scale, colorScheme: theme });
      await steps(page);
      await settled(page);
      await page.mouse.move(0, 0);
      const file = path.join(OUT, `${name}-${theme}.png`);
      await page.screenshot({ path: file });
      console.log(`media/${name}-${theme}.png: ${Math.round(fs.statSync(file).size / 1024)} KB`);
      await context.close();
    };
    const desktop = { width: 1280, height: 800 };
    await shoot('hero', desktop, 1.5, async (page) => {
      await example(page);
      await page.getByRole('button', { name: 'Next change' }).click();
      await page.getByRole('button', { name: 'Next change' }).click();
    });
    await shoot('document', desktop, 1, async (page) => {
      await openWord(page);
      await page.getByRole('button', { name: 'Compare', exact: true }).click();
      await compared(page);
      await page.getByRole('button', { name: 'Next change' }).click();
      await page.getByRole('button', { name: 'Next change' }).click();
    });
    await shoot('phone', { width: 390, height: 844 }, 2, async (page) => {
      await example(page);
      await page.getByRole('button', { name: 'Next change' }).click();
    });
  }
}

async function demo(browser, url) {
  // 1200 × 750, drawn at 1 and shrunk to a 720 × 450 GIF. (Drawn at 0.6
  // directly, the anti-aliasing of the sun icon in the theme switch varies
  // from run to run, so the GIF would not come out the same each time.)
  const { context, page } = await newPage(browser, url, { viewport: { width: 1200, height: 750 }, deviceScaleFactor: 1, colorScheme: 'light' });
  await context.addInitScript(addPointer);
  await page.reload();
  await page.waitForSelector('#__pointer', { state: 'attached' });
  const frames = [];
  // Wait until the page stops drawing: rows are measured over a few frames,
  // and the change map is drawn again after each measurement.
  const drawn = () => page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    const map = () => { const c = document.querySelector('#change-map canvas'); return c && !c.closest('[hidden]') ? c.toDataURL() : ''; };
    let last = null;
    for (let i = 0; i < 30; i++) {
      await frame();
      const now = map();
      if (now === last) return;
      last = now;
    }
  });
  const shot = async (delay) => { await drawn(); frames.push({ pixels: png.shrink(png.decode(await page.screenshot()), 720), delay }); };
  let at = { x: 600, y: 375 };
  const moveTo = async (locator, delay = 50) => {
    const box = await locator.boundingBox();
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(at.x + ((to.x - at.x) * i) / 6, at.y + ((to.y - at.y) * i) / 6);
      await shot(delay);
    }
    at = to;
  };
  const click = async (locator, delay) => {
    await moveTo(locator);
    await locator.click();
    await shot(delay);
  };

  await page.mouse.move(at.x, at.y);
  await shot(1000);
  // Try an example, then Compare.
  await click(page.locator('#drop-a').getByRole('button', { name: 'Try an example' }), 1000);
  await moveTo(page.getByRole('button', { name: 'Compare', exact: true }));
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await compared(page);
  await settled(page);
  await shot(1800);
  // Step through the changes.
  const next = page.getByRole('button', { name: 'Next change' });
  for (let i = 0; i < 3; i++) await click(next, 1100);
  // Redline.
  await click(page.locator('label:has(input[name="view"][value="redline"]) span'), 2200);
  // A new comparison of two Word files, in the Document layout.
  await click(page.getByRole('button', { name: 'New comparison' }), 900);
  await click(page.getByRole('button', { name: 'Discard' }), 700);
  await moveTo(page.getByRole('button', { name: 'Open file for the original text' }));
  await openWord(page);
  await shot(1300);
  await moveTo(page.getByRole('button', { name: 'Compare', exact: true }));
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await compared(page);
  await settled(page);
  await shot(1800);
  await click(next, 1100);
  await click(next, 1500);
  // Export a report, and open it.
  await click(page.getByRole('button', { name: 'More actions' }), 700);
  await click(page.getByRole('button', { name: 'Export report' }), 1000);
  const download = page.waitForEvent('download');
  await click(page.getByRole('button', { name: 'Export', exact: true }), 500);
  const file = path.join(os.tmpdir(), 'text-diff-readme-report.html');
  await (await download).saveAs(file);
  await page.goto(pathToFileURL(file).href);
  await page.waitForSelector('#__pointer', { state: 'attached' });
  await page.mouse.move(at.x, at.y);
  await settled(page);
  await shot(3000);
  fs.rmSync(file);
  await context.close();

  const out = gif.encode(frames);
  fs.writeFileSync(path.join(OUT, 'demo.gif'), out);
  console.log(`media/demo.gif: ${frames.length} frames, ${(out.length / 1024 / 1024).toFixed(2)} MB`);
}

async function main() {
  const { chromium } = require('@playwright/test');
  fs.mkdirSync(OUT, { recursive: true });
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb'] });
  try {
    await stills(browser, url);
    await demo(browser, url);
  } finally {
    await browser.close();
    server.close();
  }
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
