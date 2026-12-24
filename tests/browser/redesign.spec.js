'use strict';
// The redesigned page, part by part: the start screen and the results
// screen, navigation and the change map, Redline and the text font, the
// chip and the ⋯ menu, phones, and the line-number gutter.
const { test, expect } = require('@playwright/test');
const { choose, openMenu, editTexts, settled } = require('./helpers.js');

const counters = (page) => page.locator('#counters span');

test('start screen: example, Compare, the file bar, Edit texts and comparing again', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#source-a')).toHaveText('empty');
  await expect(page.locator('#drop-a')).toBeVisible();
  await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('#drop-a')).toBeHidden();
  await expect(page.locator('#source-a')).toHaveText('pasted');
  await expect(page.locator('#count-a')).toHaveText(/^\d+ lines \u00b7 \d+ characters$/);
  // Compare folds the panes into the file bar.
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#editors')).toBeHidden();
  await expect(page.locator('#file-bar')).toBeVisible();
  await expect(page.locator('#chip-a .chip-text')).toHaveText(/^Original \u00b7 pasted \u00b7 \d+ lines$/);
  await expect(page.locator('#chip-b .chip-text')).toHaveText(/^Changed \u00b7 pasted \u00b7 \d+ lines$/);
  // Counters, each with a label to read out, and the status bar.
  // The example shows every kind of change.
  // (\ufe0e keeps ↕ a plain symbol rather than an emoji.)
  await expect(counters(page)).toHaveText(['+4', '\u22123', '~3', '\u2195\ufe0e1']);
  await expect(counters(page).first()).toHaveAttribute('aria-label', '4 added lines');
  await expect(page.locator('#summary')).toHaveText('4 added \u00b7 3 removed \u00b7 3 changed \u00b7 1 moved');
  await expect(page.locator('#status-bar')).toContainText('typed text \u00b7 LF');
  await expect(page.locator('#status-bar')).toContainText('Ignore: nothing');
  await expect(page.locator('#status-bar')).toContainText('Context: 3 lines');
  await expect(page.locator('#compared-in')).toHaveText(/^Compared in \d+ ms$/);
  // Edit texts unfolds the panes with the text kept; Ctrl+Enter compares.
  await page.getByRole('button', { name: 'Edit texts' }).click();
  await expect(page.locator('#editors')).toBeVisible();
  await expect(page.locator('#text-a')).toHaveValue(/^# Release notes/);
  await page.locator('#text-b').press('Control+End');
  await page.locator('#text-b').type('One more line.\n');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#editors')).toBeHidden();
  await expect(counters(page).first()).toHaveText('+5');
});

test('a file\'s exact line endings survive Edit texts and comparing again', async ({ page }) => {
  await page.goto('./');
  for (const [side, name, text] of [['a', 'old.txt', 'one\r\ntwo\r\n'], ['b', 'new.txt', 'one\r\nthree\r\n']]) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
    await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  }
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#chip-a .chip-text')).toHaveText('Original \u00b7 old.txt \u00b7 2 lines \u00b7 UTF-8');
  // Reopen as travels with the file into the file bar.
  await expect(page.locator('#chip-a').getByLabel('Reopen the original file as')).toBeVisible();
  await expect(page.locator('#status-bar')).toContainText('UTF-8 \u00b7 CRLF');
  await page.getByRole('button', { name: 'Edit texts' }).click();
  await expect(page.locator('#file-info-a').getByLabel('Reopen the original file as')).toBeVisible();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  expect(await page.evaluate(() => App.state().compared)).toEqual({ a: 'one\r\ntwo\r\n', b: 'one\r\nthree\r\n' });
});

test('navigation outline and a change map click', async ({ page }) => {
  await page.goto('./');
  await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const map = page.locator('#change-map');
  await expect(map).toBeVisible();
  const marks = await page.evaluate(() => App.state().view.marks());
  expect(marks.length).toBeGreaterThan(1);
  // Click the last mark: that change becomes current, outlined in the
  // text color, 2px.
  const box = await map.boundingBox();
  const last = marks[marks.length - 1];
  await page.mouse.click(box.x + box.width / 2, box.y + last.y + last.h / 2);
  const total = await page.evaluate(() => App.state().layout.changes.length);
  await expect(page.locator('#position')).toHaveText(`${last.change + 1} of ${total}`);
  const outline = page.locator('.current-box');
  await expect(outline).toBeVisible();
  const style = await outline.evaluate((e) => { const s = getComputedStyle(e); return [s.borderTopWidth, s.borderTopColor, getComputedStyle(document.body).color]; });
  expect(style[0]).toBe('2px');
  expect(style[1]).toBe(style[2]);
  // The frame shows the part on screen.
  const frame = await page.locator('.map-frame').boundingBox();
  expect(frame.height).toBeGreaterThan(5);
});

test('Redline: proportional, readable width, inline word changes, blocks, move bar and folds', async ({ page }) => {
  await page.goto('./');
  const keep = Array.from({ length: 20 }, (_, i) => `Unchanged paragraph number ${i + 1} stays exactly as it was.`);
  // Long enough (64 visible characters) to count as a moved paragraph.
  const moved = 'Section nine on termination moved to the end of the whole agreement for clarity and order.';
  const a = [moved, ...keep.slice(0, 10), 'The Client shall pay each invoice within thirty days.', ...keep.slice(10), ''].join('\n');
  const b = [...keep.slice(0, 10), 'The Client shall pay each invoice within forty-five days.', 'The Supplier may suspend the services after notice.', ...keep.slice(10), moved, ''].join('\n');
  await page.locator('#text-a').fill(a);
  await page.locator('#text-b').fill(b);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await choose(page, 'view', 'redline');
  const view = page.locator('#diff');
  await expect(view).toHaveClass(/font-proportional/);
  const font = await view.locator('.redline .para').first().evaluate((e) => getComputedStyle(e).fontFamily);
  expect(font).not.toMatch(/mono|Consolas/i);
  const width = await view.locator('.redline').first().evaluate((e) => e.getBoundingClientRect().width);
  expect(width).toBeLessThanOrEqual(44 * 16 + 1);
  // A changed paragraph: removed words struck through, added underlined.
  const pair = view.locator('.redline-row.pair');
  await expect(pair.locator('del.word')).toHaveText(['thirty']);
  await expect(pair.locator('ins.word')).toHaveText(['forty-five']);
  // An added paragraph in a rounded box with +.
  const added = view.locator('.box.added');
  await expect(added.locator('.sign')).toHaveText('+');
  await expect(added).toContainText('The Supplier may suspend');
  // A moved block is a bar that links to its other place.
  await expect(view.locator('.move-bar').last()).toContainText('\u201cSection nine on termination moved to\u2026\u201d moved here from line 1');
  await view.locator('.move-bar').last().getByRole('button', { name: 'Show the moved paragraphs' }).click();
  await expect(view.locator('.move-bar').last().locator('.moved-lines')).toContainText(moved);
  // Unchanged runs fold into "N unchanged paragraphs".
  await expect(view.locator('.redline-fold').first()).toContainText(/\d+ unchanged paragraphs/);
  // Line numbers stay monospace in other views; the font can be chosen.
  await openMenu(page);
  await page.getByLabel('Monospace').check();
  await expect(view).not.toHaveClass(/font-proportional/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('text-diff.settings')).textFont)).toBe('mono');
});

test('the invisible-differences chip and the ⋯ menu', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('same text \nnext\n');
  await page.locator('#text-b').fill('same text\nnext\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#invisible-chip')).toHaveText('1 invisible difference');
  await page.locator('#invisible-chip').click();
  await expect(page.locator('#invisible li')).toHaveText(['Trailing spaces differ on 1 line (line 1).']);
  // The menu opens on its first control and closes with Escape.
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('button', { name: 'More actions' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Show whitespace')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#more-menu')).toBeHidden();
  await expect(page.getByRole('button', { name: 'More actions' })).toBeFocused();
  // "Comparison options" unfolds the panes with the options open.
  await openMenu(page);
  await page.getByRole('button', { name: 'Comparison options' }).click();
  await expect(page.locator('#options')).toBeVisible();
  await expect(page.locator('#editors')).toBeVisible();
});

test('phone: tabs, and a bottom bar with Compare', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  const compare = await page.getByRole('button', { name: 'Compare', exact: true }).boundingBox();
  expect(compare.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('tab', { name: 'Result' }).click();
  await expect(page.locator('#text-a')).toBeHidden();
  await page.getByRole('tab', { name: 'Original' }).click();
  await expect(page.locator('#text-a')).toBeVisible();
  // Long lines scroll inside their own box, not the page.
  await page.locator('#text-a').fill('x'.repeat(400));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await page.locator('#text-a').evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
});

test('the line-number gutter stays in step while scrolling, wrapping and resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./');
  // Every tenth line is long enough to wrap.
  const lines = Array.from({ length: 300 }, (_, i) => (i % 10 === 3 ? `long ${i} `.repeat(40) : `line ${i + 1}`));
  await page.locator('#text-a').fill(lines.join('\n'));
  const check = async () => {
    await page.waitForFunction(() => document.querySelectorAll('#gutter-a .gutter-inner div').length === 300);
    await settled(page);
    return page.evaluate(() => {
      const box = document.getElementById('text-a');
      const gutter = document.getElementById('gutter-a');
      const nums = gutter.querySelectorAll('.gutter-inner div');
      const total = [...nums].reduce((sum, d) => sum + d.getBoundingClientRect().height, 0);
      const pad = parseFloat(getComputedStyle(box).paddingTop) + parseFloat(getComputedStyle(box).paddingBottom);
      return { content: Math.round(box.scrollHeight - pad), numbers: Math.round(total), scroll: [box.scrollTop, gutter.scrollTop], wrapped: nums[3].getBoundingClientRect().height };
    });
  };
  let r = await check();
  expect(Math.abs(r.content - r.numbers)).toBeLessThanOrEqual(2);
  expect(r.wrapped).toBeGreaterThan(48);
  // Scroll the text: the gutter follows.
  await page.locator('#text-a').evaluate((e) => { e.scrollTop = 2000; e.dispatchEvent(new Event('scroll')); });
  await expect.poll(() => page.evaluate(() => document.getElementById('gutter-a').scrollTop)).toBe(
    await page.evaluate(() => document.getElementById('text-a').scrollTop));
  // Narrower: lines wrap more, the numbers grow with them.
  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForFunction((before) => document.querySelectorAll('#gutter-a .gutter-inner div')[3].getBoundingClientRect().height > before, r.wrapped);
  r = await check();
  expect(Math.abs(r.content - r.numbers)).toBeLessThanOrEqual(2);
  await editTexts(page);
});
