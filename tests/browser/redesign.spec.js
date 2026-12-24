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

test('Redline: joined paragraphs, inline word changes, blocks, move bar, folds and navigation', async ({ page }) => {
  await page.goto('./');
  // Hard-wrapped prose: each paragraph is two or three lines, with blank
  // lines between paragraphs, and a list whose items stay apart.
  const keep = Array.from({ length: 20 }, (_, i) => `Unchanged paragraph number ${i + 1} stays\nexactly as it was before.`);
  const moved = 'Section nine on termination moved to the end of the whole\nagreement, for clarity and for a better order of reading.';
  const pay = (days) => `The Client shall pay each invoice\nwithin ${days} days of receiving it\nby bank transfer to the Supplier.`;
  const list = '- first item\n- second item';
  const a = [moved, ...keep.slice(0, 10), pay('thirty'), list, ...keep.slice(10), ''].join('\n\n');
  const b = [...keep.slice(0, 10), pay('forty-five'), 'The Supplier may suspend the services\nafter written notice.', list, ...keep.slice(10), moved, ''].join('\n\n');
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
  // "n of N" and the outline walk the changes in order, each onto its row.
  const total = await page.evaluate(() => App.state().layout.changes.length);
  expect(total).toBe(4);
  for (let i = 0; i < total; i++) {
    await page.locator('#next').click();
    await expect(page.locator('#position')).toHaveText(`${i + 1} of ${total}`);
    await expect(view.locator(`.row[data-change="${i}"]`).first()).toBeInViewport();
  }
  // A changed paragraph: its three lines joined, removed words struck
  // through and added words underlined.
  const pair = view.locator('.redline-row.pair');
  await expect(pair).toHaveCount(1);
  await expect(pair.locator('.text')).toHaveText('The Client shall pay each invoice within thirtyforty-five days of receiving it by bank transfer to the Supplier.');
  await expect(pair.locator('del.word')).toHaveText(['thirty']);
  await expect(pair.locator('ins.word')).toHaveText(['forty-five']);
  await expect(pair.locator('.sr-only')).toHaveText('Changed paragraph, old lines 34\u201336, new lines 31\u201333. ');
  // An added paragraph, joined, in a rounded box with +.
  const added = view.locator('.box.added');
  await expect(added.locator('.sign')).toHaveText('+');
  await expect(added.locator('p .text')).toHaveText(['The Supplier may suspend the services after written notice.']);
  // A moved block is a bar that names its old line and links to it.
  const bar = view.locator('.move-bar').last();
  await expect(bar).toContainText('\u201cSection nine on termination moved to\u2026\u201d moved here from line 1');
  await bar.getByRole('button', { name: 'Show the moved paragraphs' }).click();
  await expect(bar.locator('.moved-lines')).toContainText('agreement, for clarity');
  await bar.getByRole('button', { name: 'Go to the old place' }).click();
  await expect(view.locator('.move-bar').first()).toBeInViewport();
  await expect(view.locator('.move-bar').first()).toContainText('moved to line ');
  // Unchanged runs fold into "N unchanged paragraphs"; list items count
  // one each.
  await expect(view.locator('.redline-fold').first()).toContainText(/\d+ unchanged paragraphs/);
  await expect(view.locator('.redline .para .text').filter({ hasText: /item$/ })).toHaveText(['first item', 'second item'].map((x) => `- ${x}`));
  // The change map has one mark per change; clicking one jumps to it.
  const marks = await page.evaluate(() => App.state().view.marks());
  expect(marks.map((m) => m.change)).toEqual([0, 1, 2, 3]);
  const box = await page.locator('#change-map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + marks[1].y + marks[1].h / 2);
  await expect(page.locator('#position')).toHaveText(`2 of ${total}`);
  await expect(pair).toBeInViewport();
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

async function openWithButton(page, side, name, text) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.locator(`#source-${side}`)).toHaveText(name);
}

test('New comparison, and replacing one side from the file bar', async ({ page }) => {
  await page.goto('./');
  await openWithButton(page, 'a', 'v1.txt', 'one\ntwo\n');
  await openWithButton(page, 'b', 'v2.txt', 'one\nthree\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  // Escape on the results screen changes nothing.
  await page.locator('#more').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#file-bar')).toBeVisible();
  await expect(page.locator('#chip-a .chip-text')).toHaveText('Original \u00b7 v1.txt \u00b7 2 lines \u00b7 UTF-8');
  // Opened files can be opened again, so New comparison doesn't ask.
  const button = page.getByRole('button', { name: 'New comparison' });
  await expect(button).toHaveAttribute('title', 'New comparison (Alt+N)');
  await button.click();
  await expect(page.locator('#new-confirm')).toBeHidden();
  await expect(page.locator('#editors')).toBeVisible();
  await expect(page.locator('#file-bar')).toBeHidden();
  await expect(page.locator('#results')).toBeHidden();
  for (const side of ['a', 'b']) {
    await expect(page.locator(`#text-${side}`)).toHaveValue('');
    await expect(page.locator(`#source-${side}`)).toHaveText('empty');
    await expect(page.locator(`#drop-${side}`)).toBeVisible();
  }
  await expect(page.locator('#text-a')).toBeFocused();
  expect(await page.evaluate(() => App.state().result)).toBeNull();
  // Two other files, compared.
  await openWithButton(page, 'a', 'old.md', 'alpha\nbeta\n');
  await openWithButton(page, 'b', 'new.md', 'alpha\nbeta\ngamma\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added');
  // A file name in the file bar opens a file for that side only, and the
  // comparison runs again at once, staying on the results screen.
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Changed: new.md. Open another file in its place' }).click();
  await (await chooser).setFiles({ name: 'newer.md', mimeType: 'text/plain', buffer: Buffer.from('alpha\ndelta\n') });
  await expect(page.locator('#chip-b .chip-text')).toHaveText('Changed \u00b7 newer.md \u00b7 2 lines \u00b7 UTF-8');
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  await expect(page.locator('#editors')).toBeHidden();
  expect(await page.evaluate(() => App.state().compared)).toEqual({ a: 'alpha\nbeta\n', b: 'alpha\ndelta\n' });
  // Dropping a file on a name does the same.
  const dt = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['alpha\ndelta\n'], 'same.md', { type: 'text/plain' }));
    return data;
  });
  for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#chip-a .chip-file', type, { dataTransfer: dt });
  await expect(page.locator('#chip-a .chip-text')).toHaveText('Original \u00b7 same.md \u00b7 2 lines \u00b7 UTF-8');
  await expect(page.locator('#summary')).toHaveText('The texts are identical');
  await expect(page.locator('#file-bar')).toBeVisible();
});

test('New comparison asks first about typed text, in the page; Alt+N and the phone menu', async ({ page }) => {
  await page.goto('./');
  page.on('dialog', () => { throw new Error('no browser dialogs'); });
  await page.locator('#text-a').fill('typed one\n');
  await page.locator('#text-b').fill('typed two\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
  // Alt+N asks; Keep (the focused choice) and Escape keep everything.
  await page.keyboard.press('Alt+KeyN');
  const ask = page.getByRole('alertdialog');
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('typed text will be cleared');
  await expect(page.getByRole('button', { name: 'Keep' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask).toBeHidden();
  await expect(page.getByRole('button', { name: 'New comparison' })).toBeFocused();
  await expect(page.locator('#file-bar')).toBeVisible();
  expect(await page.evaluate(() => App.state().compared)).toEqual({ a: 'typed one\n', b: 'typed two\n' });
  // Discard clears both sides.
  await page.getByRole('button', { name: 'New comparison' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.locator('#editors')).toBeVisible();
  await expect(page.locator('#text-a')).toHaveValue('');
  await expect(page.locator('#text-b')).toHaveValue('');
  await expect(page.locator('#results')).toBeHidden();
  // On a phone the button is in the ⋯ menu.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#text-a').fill('phone a\n');
  await page.getByRole('tab', { name: 'Changed' }).click();
  await page.locator('#text-b').fill('phone b\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#new-comparison')).toBeHidden();
  await openMenu(page);
  const item = page.locator('#more-menu').getByRole('button', { name: 'New comparison' });
  expect((await item.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await item.click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.locator('#text-a')).toBeVisible();
  await expect(page.locator('#text-a')).toHaveValue('');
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
