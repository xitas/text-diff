'use strict';
// Invisible differences: the notes, and Show whitespace (symbols drawn
// without changing what is copied).
const { test, expect } = require('@playwright/test');
const { showRow, openMenu, editTexts, compareThenEdit, compareNow } = require('./helpers.js');

async function openFile(page, side, name, content) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
}

const notes = (page) => page.locator('#invisible li');

test('texts that look the same: the notes say exactly how they differ', async ({ page }) => {
  await page.goto('./');
  await openFile(page, 'a', 'a.txt', 'Total: 10\u00a0km\r\nname: paypal\r\nend \r\ncaf\u00e9\r\n');
  await openFile(page, 'b', 'b.txt', '\ufeffTotal: 10 km\nname: p\u0430yp\u0430l\nend\ncafe\u0301\n');
  await compareNow(page);
  // A chip counts them and opens the notes.
  const chip = page.locator('#invisible-chip');
  await expect(chip).toHaveText('6 invisible differences');
  await expect(page.locator('#invisible')).toBeHidden();
  await chip.click();
  await expect(chip).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#invisible')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Invisible differences' })).toBeVisible();
  await expect(notes(page)).toHaveText([
    'A byte order mark (an invisible mark at the very start) is only in the changed text.',
    'Line endings differ: the original uses \\r\\n (Windows) on 4 lines, the changed text uses \\n (Unix) on 4 lines.',
    'Trailing spaces differ on 1 line (line 3).',
    'Special spaces differ on 1 line (line 1): no-break space (U+00A0).',
    'Unicode normalization differs on 1 line (line 4): the same letters are stored as one character in one text and as a letter plus accent in the other.',
    'Look-alike letters from different alphabets on 1 line (line 2): Latin a (U+0061) and Cyrillic \u0430 (U+0430).',
  ]);
});

test('typed texts: zero-width characters and tabs; no notes when there is nothing invisible', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('pass\u200bword\n\tindented\n');
  await page.locator('#text-b').fill('password\n    indented\n');
  await compareThenEdit(page);
  await expect(notes(page)).toHaveText([
    'Tabs and spaces differ on 1 line (line 2).',
    'Invisible characters differ on 1 line (line 1): zero width space (U+200B).',
  ]);
  await page.locator('#text-b').fill('pass\u200bword\n\tindented\n');
  await expect(page.locator('#summary')).toHaveText('The texts are identical');
  await expect(page.locator('#invisible-chip')).toBeHidden();
  await expect(page.locator('#invisible')).toBeHidden();
});

test('Show whitespace draws symbols, keeps emoji whole, and copying is unchanged', async ({ page, browserName }) => {
  await page.goto('./');
  await openFile(page, 'a', 'a.txt', 'a b\tc\u00a0d\u200be 👨‍👩‍👧\r\nnext line\r\n');
  await openFile(page, 'b', 'b.txt', 'a b\tc d\n');
  await compareNow(page);
  await expect(page.locator('#diff .ws')).toHaveCount(0);
  await openMenu(page);
  await page.getByLabel('Show whitespace').check();
  const row = await showRow(page, 'a b\tc\u00a0d\u200be 👨‍👩‍👧');
  const left = row.locator('.cell-left');
  const symbols = await left.locator('.ws, .ws-eol').evaluateAll((els) => els.map((e) => [e.className, getComputedStyle(e, '::before').content]));
  expect(symbols).toEqual([
    ['ws ws-space', '"\u00b7"'], ['ws ws-tab', '"\u2192"'], ['ws ws-nbsp', '"\u237d"'], ['ws ws-zw', '"\u25ca"'],
    ['ws ws-space', '"\u00b7"'], ['ws-eol ws-crlf', '"\u240d\u21b5"'],
  ]);
  // The family emoji (joined by zero-width joiners) is not split.
  await expect(left.locator('.text')).toContainText('👨‍👩‍👧');
  // The symbols are drawn, not copied.
  const copied = await page.evaluate(([i, viaEvent]) => {
    const view = document.getElementById('diff');
    const text = view.querySelector(`.row[data-index="${i}"] .cell-left .text`);
    const range = document.createRange();
    range.selectNodeContents(text);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    view.setAttribute('data-select-side', 'left');
    if (!viaEvent) return App.state().view.selectionText();
    const data = new DataTransfer();
    view.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData('text/plain');
  }, [Number(await row.getAttribute('data-index')), browserName === 'chromium']);
  expect(copied).toBe('a b\tc\u00a0d\u200be 👨‍👩‍👧');
  // Turned off, the symbols go and the setting is remembered.
  await openMenu(page);
  await page.getByLabel('Show whitespace').uncheck();
  await expect(page.locator('#diff .ws')).toHaveCount(0);
});
