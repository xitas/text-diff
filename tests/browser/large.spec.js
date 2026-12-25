'use strict';
// Large texts: selecting and copying across scrolled-away rows, large
// pastes kept out of the text box, and the 2,000-line limit. (The 100,000-
// line file's speed and scrolling are checked in test:slow, in
// tests/slow/large-browser.test.js.)
const { test, expect } = require('@playwright/test');
const { choose, compareNow, editTexts } = require('./helpers.js');

test('selecting and copying gives the plain lines, even across scrolled-away rows', async ({ page, browserName }) => {
  const lines = Array.from({ length: 3000 }, (_, i) => `row ${i + 1} text`);
  const changed = lines.slice();
  changed[1500] = 'row 1501 CHANGED';
  await page.goto('./');
  await page.evaluate(([x, y]) => {
    App.setText('a', x);
    App.setText('b', y);
  }, [lines.join('\n') + '\n', changed.join('\n') + '\n']);
  await compareNow(page);
  await choose(page, 'view', 'inline');
  await expect(page.locator('#diff .row').first()).toBeVisible();
  // Select from inside row 2 to inside row 4, then copy.
  // Chromium takes clipboard data on a synthetic copy event; Firefox
  // ignores it, so there the text the copy handler would write is read.
  const copy = () => page.locator('#diff').evaluate((view, viaEvent) => {
    if (!viaEvent) return App.state().view.selectionText();
    const data = new DataTransfer();
    view.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData('text/plain');
  }, browserName === 'chromium');
  await page.locator('#diff').evaluate((view) => {
    const text = (i) => view.querySelector(`.row[data-index="${i}"] .text`).firstChild;
    const range = document.createRange();
    range.setStart(text(1), 4);
    range.setEnd(text(3), 5);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  expect(await copy()).toBe('2 text\nrow 3 text\nrow 4');
  // Scrolled far away, the selected rows stay, and copying still works.
  await page.locator('#diff').evaluate((v) => { v.scrollTop = v.scrollHeight / 2; });
  await page.locator('#diff').evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(page.locator('#diff .row[data-index="1"]')).toHaveCount(1);
  await expect(page.locator('#diff .row[data-index="2"]')).toHaveCount(0);
  expect(await copy()).toBe('2 text\nrow 3 text\nrow 4');
});

test('a large paste is kept out of the text box', async ({ page, browserName }) => {
  await page.goto('./');
  const big = Array.from({ length: 20000 }, (_, i) => `pasted line ${i + 1}`).join('\n') + '\n';
  await page.locator('#text-a').focus();
  // Firefox ignores clipboard data on a synthetic paste event, so there the
  // text arrives the way a paste hands it over (App.setText).
  await page.locator('#text-a').evaluate((box, [text, viaEvent]) => {
    if (!viaEvent) { App.setText('a', text); return; }
    const data = new DataTransfer();
    data.setData('text/plain', text);
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [big, browserName === 'chromium']);
  await expect(page.locator('#text-a')).toBeHidden();
  await expect(page.locator('#big-a .big-text-size')).toHaveText(/^Large text: 20,000 lines, \d{3} thousand characters$/);
  await page.locator('#text-b').fill('pasted line 1\n');
  await compareNow(page);
  await expect(page.locator('#summary')).toHaveText('19999 removed');
  // After that, edits to large texts wait for Compare.
  await editTexts(page);
  await page.locator('#text-b').fill('pasted line 2\n');
  await expect(page.locator('#status')).toHaveText('These texts are large, so the result updates when you press Compare.');
  await page.locator('#big-a').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('#text-a')).toBeVisible();
  await expect(page.locator('#text-a')).toBeFocused();
});

test('up to 2,000 lines stay in the text box; more go to the card', async ({ page }) => {
  await page.goto('./');
  const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n') + '\n';
  await page.evaluate((t) => App.setText('a', t), lines(2000));
  await expect(page.locator('#text-a')).toBeVisible();
  await expect(page.locator('#big-a')).toBeHidden();
  await page.evaluate((t) => App.setText('a', t), lines(2001));
  await expect(page.locator('#text-a')).toBeHidden();
  await expect(page.locator('#big-a .big-text-size')).toHaveText(/^Large text: 2,001 lines/);
});
