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

const { SAMPLE, LONG } = require('../helpers/sample.js');

// Unfolds the text panes if the results screen has folded them.
async function editTexts(page) {
  if (await page.evaluate(() => App.screen()) === 'results') await page.getByRole('button', { name: 'Edit texts' }).click();
  await expect(page.locator('#editors')).toBeVisible();
}

// Fills both boxes and compares (the panes fold into the file bar).
async function compareSample(page, a = SAMPLE.a, b = SAMPLE.b) {
  await editTexts(page);
  await page.locator('#text-a').fill(a);
  await page.locator('#text-b').fill(b);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
}

// Presses Compare, unfolding the panes first if the results hid them.
async function compareNow(page) {
  await editTexts(page);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
}

// Presses Compare, then Edit texts: the panes stay open and the results
// below them follow every edit from then on.
async function compareThenEdit(page) {
  await compareNow(page);
  await expect(page.locator('#results')).toBeVisible();
  await editTexts(page);
}

// Opens the ⋯ menu of less-used actions.
async function openMenu(page) {
  if (await page.locator('#more-menu').isHidden()) await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.locator('#more-menu')).toBeVisible();
}

// Opens the comparison options (from the Compare bar).
async function openOptions(page) {
  await editTexts(page);
  if (await page.locator('#options').isHidden()) await page.locator('#options-toggle').click();
  await expect(page.locator('#options')).toBeVisible();
}

// Picks a segmented choice (view, detail) by clicking its visible label, as
// a person would; the radio inside is visually hidden.
async function choose(page, name, value) {
  await page.locator(`label:has(input[name="${name}"][value="${value}"]) span`).click();
  await expect(page.locator(`input[name="${name}"][value="${value}"]`)).toBeChecked();
}

// With virtual scrolling only rows near the screen exist in the page, so
// what the page shows is checked on the layout model it draws from, and a
// row is scrolled into view before its drawing is checked.

// The rows of the current layout: { fold } for a fold (its hidden count),
// { left, right } side by side, or { text, a, b, kind } in one column.
function layoutModel(page) {
  return page.evaluate(() => {
    const layout = App.state().layout;
    if (!layout) return [];
    return layout.rows.map((r) => {
      if (r.fold) return { fold: r.count };
      if ('left' in r) return { left: r.left && r.left.text, right: r.right && r.right.text };
      return { text: r.text, a: r.a, b: r.b, kind: r.kind };
    });
  });
}

// Hidden-line counts of the folds, in order.
async function foldCounts(page) {
  return (await layoutModel(page)).filter((r) => 'fold' in r).map((r) => r.fold);
}

// Scrolls the n-th row matching test(row) into view; returns its locator.
async function showRowWhere(page, test, what) {
  // Sent as source text: the page's policy forbids eval, as it should.
  const index = await page.evaluate(`(() => {
    const rows = App.state().layout.rows;
    const i = rows.findIndex(${test});
    if (i >= 0) App.state().view.scrollToRow(i);
    return i;
  })()`);
  if (index < 0) throw new Error(`no row: ${what}`);
  const row = page.locator(`#diff .row[data-index="${index}"]`);
  await expect(row).toBeVisible();
  return row;
}

// The first row with a line of exactly this text, scrolled into view.
function showRow(page, text) {
  const t = JSON.stringify(text);
  return showRowWhere(page, `(r) => !r.fold && ('left' in r ? (r.left && r.left.text === ${t}) || (r.right && r.right.text === ${t}) : r.text === ${t})`, text);
}

// The n-th fold row (0-based), scrolled into view.
function showFold(page, n = 0) {
  return showRowWhere(page, `((seen) => (r) => r.fold && seen++ === ${n})(0)`, `fold ${n}`);
}

// The boxes of these elements, once all are on screen. Rows in the results
// are drawn again after a scroll, resize or view change, so an element found
// a moment ago may be gone (its box null): retry until every one is there.
async function boxes(...locators) {
  let out = [];
  await expect.poll(async () => {
    out = await Promise.all(locators.map((l) => l.boundingBox()));
    return out.every(Boolean);
  }, { message: 'every element has a box' }).toBe(true);
  return out;
}

module.exports = {
  FILE_URL, settled, watch, withKit, waitForStored, SAMPLE, LONG, compareSample, choose, editTexts, openMenu, openOptions, compareNow, compareThenEdit,
  layoutModel, foldCounts, showRow, showFold, boxes,
};
