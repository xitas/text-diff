'use strict';
// Shared helpers for browser tests.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { expect } = require('@playwright/test');

const FILE_URL = pathToFileURL(path.join(__dirname, '..', '..', 'index.html')).href;

// Waits until no CSS transition or animation is running, so colors and
// sizes read afterwards are final.
async function settled(page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
}

// Records console errors, page errors and every request the page makes.
function watch(page) {
  const errors = [];
  const requests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => requests.push(r.url()));
  return { errors, requests };
}

// Runs in the page: WCAG contrast helpers.
function contrastKit() {
  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  return { parse, ratio, bgOf };
}

// Runs fn(kit, arg) in the page, with the contrast kit built in there.
// Passed as source text because the page's policy rightly forbids eval.
function withKit(page, fn, arg) {
  return page.evaluate(`(${fn})((${contrastKit})(), ${JSON.stringify(arg ?? null)})`);
}

// Waits until a localStorage write is visible to another page of the same
// browser. Chromium passes writes to the browser process asynchronously,
// and a reload (from file:// especially) can start in a new process that
// reads storage before the write has arrived.
async function waitForStored(page, key, value) {
  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    await expect.poll(() => other.evaluate((k) => localStorage.getItem(k), key)).toBe(value);
  } finally {
    await other.close();
  }
}

// A pair with every kind of change: a moved block, a changed line with a
// typo, removed and added lines, a long line that wraps, and unchanged runs
// long enough to fold.
const L = (...x) => x.map((l) => l + '\n').join('');
const FN = ['function total(items) {', '  let sum = 0;', '  for (const x of items) sum += x;', '  return sum;', '}'];
const BODY = Array.from({ length: 30 }, (_, i) => `unchanged line number ${i + 1}`);
const LONG = 'This long paragraph keeps going so that it has to wrap onto several lines in the narrow phone layout '.repeat(3).trim();
const SAMPLE = {
  a: L('Title', ...FN, ...BODY.slice(0, 15), 'I recieve the mail every day', 'old line', LONG, ...BODY.slice(15)),
  b: L('Title', ...BODY.slice(0, 15), 'I receive the post every day', 'new line one', 'new line two', LONG + ' Added.', ...BODY.slice(15), ...FN),
};

// Fills both boxes and compares.
async function compareSample(page, a = SAMPLE.a, b = SAMPLE.b) {
  await page.locator('#text-a').fill(a);
  await page.locator('#text-b').fill(b);
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
}

module.exports = { FILE_URL, settled, watch, withKit, waitForStored, SAMPLE, compareSample };
