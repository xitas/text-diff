'use strict';
// The results interface in a real page: views, detail levels, moves, folds,
// navigation, the summary, the phone layout and the options panel.
const { test, expect } = require('@playwright/test');
const {
  compareSample, watch, waitForStored, choose, layoutModel, foldCounts, showRow, showFold, LONG, editTexts, openMenu,
  openOptions, SAMPLE,
} = require('./helpers.js');

const pickView = (page, v) => choose(page, 'view', v);
const pickDetail = (page, v) => choose(page, 'detail', v);

test('three views of the same result, with the summary', async ({ page }) => {
  const seen = watch(page);
  await page.goto('./');
  await compareSample(page);
  await expect(page.locator('#summary')).toHaveText('2 added \u00b7 1 removed \u00b7 2 changed \u00b7 1 moved');

  // Side by side: two columns, filler cells, the changed pair on one row.
  await expect(page.locator('input[name=view][value=split]')).toBeChecked();
  const pair = await showRow(page, 'I recieve the mail every day');
  await expect(pair.locator('.cell-left')).toContainText('I recieve the mail');
  await expect(pair.locator('.cell-right')).toContainText('I receive the post');
  const filled = await showRow(page, 'new line two');
  await expect(filled.locator('.cell-left')).toHaveClass(/filler/);
  const box = await pair.boundingBox();
  const left = await pair.locator('.cell-left').boundingBox();
  const right = await pair.locator('.cell-right').boundingBox();
  expect(Math.abs(left.y - right.y)).toBeLessThan(1);
  expect(left.width).toBeCloseTo(right.width, 0);
  expect(box.width).toBeGreaterThan(left.width * 1.9);

  // Inline: removed lines above added lines, both numbers on unchanged ones.
  await pickView(page, 'inline');
  const texts = (await layoutModel(page)).map((r) => r.text);
  expect(texts.indexOf('old line')).toBeGreaterThan(-1);
  expect(texts.indexOf('old line')).toBeLessThan(texts.indexOf('new line one'));
  const same = await showRow(page, 'unchanged line number 1');
  await expect(same.locator('.num')).toHaveText(['7', '2']);

  // Changes only: folds with their count; clicking one opens it in place.
  await pickView(page, 'changes');
  await expect.poll(() => foldCounts(page)).toEqual([9, 9]);
  const fold = await showFold(page, 0);
  // One quiet row: "⋯ 9 unchanged lines · Show".
  await expect(fold.locator('.fold-label')).toHaveText('\u22ef 9 unchanged lines');
  await expect(fold.getByRole('button', { name: 'Show 9 unchanged lines' })).toHaveText('Show');
  const before = (await layoutModel(page)).length;
  await fold.locator('button').click();
  await expect.poll(() => foldCounts(page)).toEqual([9]);
  expect((await layoutModel(page)).length).toBe(before - 1 + 9);
  await showRow(page, 'unchanged line number 4');
  await openMenu(page);
  await expect(page.locator('#context-field')).toBeVisible();
  expect(seen.errors).toEqual([]);
});

// Context lines change the layout, whatever the window size: the folds
// shrink by the expected amount, and a line 7 lines from a change shows
// with 10 lines of context but not with 3. One page, resized from short to
// tall, rather than a page load for each size.
test('context lines fold unchanged runs, in a short and a tall window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto('./');
  await compareSample(page);
  await pickView(page, 'changes');
  // The second change follows "unchanged line number 15"; number 9 is the
  // 7th unchanged line before it.
  const SEVENTH = 'unchanged line number 9';
  const has = async (text) => (await layoutModel(page)).some((r) => r.text === text);
  const expected = { 0: [1, 15, 15], 3: [9, 9], 5: [5, 5], 10: [] };
  await openMenu(page);
  for (const [height, steps] of [[500, ['3', '0', '5', '10', '3']], [1400, ['0', '5', '3']]]) {
    await page.setViewportSize({ width: 1280, height });
    for (const n of steps) {
      await page.locator('#context').selectOption(n);
      await expect.poll(() => foldCounts(page)).toEqual(expected[n]);
      expect(await has(SEVENTH), `${SEVENTH} with ${n} context lines, ${height} px`).toBe(n === '10');
      if (expected[n].length) await expect((await showFold(page, 0)).locator('.fold-label')).toHaveText(new RegExp(`^\u22ef ${expected[n][0]} unchanged lines?$`));
    }
    await page.locator('#context').selectOption('10');
    await expect.poll(() => has(SEVENTH)).toBe(true);
    const row = await showRow(page, SEVENTH);
    await expect(row.locator('.num')).toHaveText(['15', '10']);
    // Scrolled into view inside the results list.
    const r = await row.boundingBox();
    const list = await page.locator('#diff').boundingBox();
    expect(r.y).toBeGreaterThanOrEqual(list.y);
    expect(r.y + r.height).toBeLessThanOrEqual(list.y + list.height + 1);
  }
});

test('detail levels: whole lines, words or characters', async ({ page }) => {
  await page.goto('./');
  await compareSample(page);
  const pair = await showRow(page, 'I recieve the mail every day');
  await expect(pair.locator('del.word')).toHaveText(['i', 'mail']);
  await expect(pair.locator('ins.word')).toHaveText(['i', 'post']);
  // Struck through and underlined, not only colored.
  expect(await pair.locator('del.word').first().evaluate((e) => getComputedStyle(e).textDecorationLine)).toContain('line-through');
  expect(await pair.locator('ins.word').first().evaluate((e) => getComputedStyle(e).textDecorationLine)).toContain('underline');
  await pickDetail(page, 'lines');
  await expect(pair.locator('del, ins')).toHaveCount(0);
  await expect(pair.locator('.sign')).toHaveText(['\u2212', '+']);
  await pickDetail(page, 'chars');
  const chars = await pair.locator('ins.word').allTextContents();
  expect(chars.join('').length).toBeLessThan('ipost'.length + 2);
  expect(chars.length).toBeGreaterThan(0);
});

test('moved blocks are marked at both places and link to each other', async ({ page }) => {
  await page.goto('./');
  await compareSample(page);
  for (const view of ['split', 'inline']) {
    await pickView(page, view);
    const away = page.getByRole('button', { name: /Moved to line \d+/ });
    await expect(away).toHaveText('Moved to line 36');
    await away.click();
    const here = page.getByRole('button', { name: 'Moved from line 2' });
    await expect(here).toBeFocused();
    await expect(here).toBeInViewport();
    await here.click();
    await expect(away).toBeFocused();
    // A gray bar and the ↕ sign, not a new color.
    const moved = page.locator('#diff .moved').first();
    expect(await moved.evaluate((e) => getComputedStyle(e).boxShadow)).toMatch(/inset/);
    await expect(moved.locator('.sign')).toHaveText('\u2195\ufe0e');
  }
});

test('navigation: buttons, Alt+arrows, the outline and announcements', async ({ page }) => {
  await page.goto('./');
  await compareSample(page);
  const pos = page.locator('#position');
  await expect(pos).toHaveText('3 changes');
  await expect(page.getByRole('button', { name: 'Previous change' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next change' }).click();
  await expect(pos).toHaveText('1 of 3');
  await expect(pos).toHaveAttribute('aria-label', 'Change 1 of 3');
  await expect(page.locator('#announce')).toHaveText('Change 1 of 3');
  const outline = page.locator('.current-box');
  await expect(outline).toBeVisible();
  await page.locator('#diff').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(pos).toHaveText('2 of 3');
  // The outline surrounds the current change's rows.
  const first = await showRow(page, 'I recieve the mail every day');
  const ob = await outline.boundingBox();
  const fb = await first.boundingBox();
  expect(Math.abs(ob.y - fb.y)).toBeLessThan(2);
  await page.keyboard.press('Alt+ArrowDown');
  await expect(pos).toHaveText('3 of 3');
  await expect(page.getByRole('button', { name: 'Next change' })).toBeDisabled();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(pos).toHaveText('2 of 3');
  // Typing in a text box keeps Alt+arrows for the text box.
  await editTexts(page);
  await page.locator('#text-a').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(pos).toHaveText('2 of 3');
});

test('screen readers: each line has a hidden label, the summary is a status', async ({ page }) => {
  await page.goto('./');
  await compareSample(page);
  await pickView(page, 'inline');
  await expect(page.locator('#summary')).toHaveAttribute('role', 'status');
  for (const [text, label] of [['new line one', 'Added, line 18. '], ['I recieve the mail every day', 'Changed, old, line 22. '],
    ['function total(items) {', 'Moved away, line 2. '], ['unchanged line number 1', 'Unchanged, line 2. ']]) {
    await expect((await showRow(page, text)).locator('.sr-only').first()).toHaveText(label);
  }
  await expect(page.locator('#diff')).toHaveAttribute('aria-rowcount', /\d+/);
});

test('identical texts, and texts identical except for ignored differences', async ({ page }) => {
  await page.goto('./');
  await compareSample(page, 'a\nb\n', 'a\nb\n');
  await expect(page.locator('#summary')).toHaveText('The texts are identical');
  await expect(page.locator('#position')).toHaveText('');
  await openOptions(page);
  await page.getByLabel('Upper and lower case').check();
  await compareSample(page, 'Hello\n', 'hello\n');
  await expect(page.locator('#summary')).toHaveText('The texts are identical except for ignored differences');
});

test('on a phone, side by side shows inline with a note, and nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  // One pane at a time: fill each through its tab, then compare.
  await page.locator('#text-a').fill(SAMPLE.a);
  await page.getByRole('tab', { name: 'Changed' }).click();
  await page.locator('#text-b').fill(SAMPLE.b);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Result' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#text-b')).toBeHidden();
  // The bottom bar holds ‹ n of N ›.
  const nav = await page.locator('.nav').boundingBox();
  expect(nav.y + nav.height).toBeGreaterThan(844 - 80);
  await expect(page.locator('input[name=view][value=split]')).toBeChecked();
  await expect(page.locator('#view-note')).toHaveText('Side by side needs a wider screen, so the inline view is shown.');
  expect((await layoutModel(page)).some((r) => 'left' in r), 'no side-by-side rows in the layout').toBe(false);
  await expect(page.locator('#diff .split-row')).toHaveCount(0);
  await expect(page.locator('#diff .line-row').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await page.locator('#diff').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  // The long line wraps.
  const long = await showRow(page, LONG);
  expect((await long.boundingBox()).height).toBeGreaterThan(60);
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(page.locator('#view-note')).toBeHidden();
  await expect(page.locator('#diff .split-row').first()).toBeVisible();
});

test('options panel: folded, remembered, and applied', async ({ page }) => {
  await page.goto('./');
  const options = page.locator('#options');
  await expect(options).toBeHidden();
  await expect(page.getByLabel('Upper and lower case')).toBeHidden();
  // The Compare bar sums up the options and opens them.
  await expect(page.locator('#options-summary')).toHaveText('Comparing exactly \u00b7 line endings and Unicode forms treated the same.');
  await page.getByRole('button', { name: 'Options' }).click();
  await expect(page.locator('#options-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Compare all whitespace')).toBeChecked();
  await expect(page.getByLabel('Windows (\\r\\n) and Unix (\\n) line endings')).toBeChecked();
  await expect(page.getByLabel('Letters typed in different Unicode forms (NFC)')).toBeChecked();
  await compareSample(page, 'a  b\nX\n', 'a b\nx\n');
  await expect(page.locator('#summary')).toHaveText('2 changed');
  await openOptions(page);
  await page.getByLabel('Ignore changes in the amount of whitespace').check();
  await expect(page.locator('#summary')).toHaveText('1 changed');
  await expect(page.locator('#options-summary')).toHaveText('Ignoring amount of whitespace \u00b7 line endings and Unicode forms treated the same.');
  await page.getByLabel('Upper and lower case').check();
  await expect(page.locator('#summary')).toHaveText('The texts are identical except for ignored differences');
  await pickView(page, 'changes');
  await waitForStored(page, 'text-diff.settings',
    JSON.stringify({ ignoreWhitespace: 'amount', ignoreCase: true, ignoreBlankLines: false, normalizeLineEndings: true,
      normalizeUnicode: true, view: 'changes', detail: 'words', contextLines: 3, showWhitespace: false, textFont: 'auto' }));
  await page.reload();
  await openOptions(page);
  await expect(page.getByLabel('Upper and lower case')).toBeChecked();
  await expect(page.getByLabel('Ignore changes in the amount of whitespace')).toBeChecked();
  await expect(page.locator('input[name=view][value=changes]')).toBeChecked();
});

// Before the first Compare, and after Clear, there are no results, whatever
// is typed, swapped or set. A fake clock runs past the typing delay at once.
test('no results before the first Compare or after Clear', async ({ page }) => {
  await page.clock.install();
  await page.goto('./');
  const noResult = async () => {
    await page.clock.runFor(2000);
    expect(await page.evaluate(() => App.state().result)).toBeNull();
    await expect(page.locator('#results')).toBeHidden();
    await expect(page.locator('#summary')).toHaveText('');
  };
  await page.locator('#text-a').fill('one\ntwo\n');
  await page.locator('#text-b').fill('one\nthree\n');
  await page.getByRole('button', { name: 'Swap sides' }).click();
  await openOptions(page);
  await page.getByLabel('Upper and lower case').check();
  await noResult();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  await editTexts(page);
  await page.getByRole('button', { name: 'Clear both' }).click();
  await page.locator('#text-a').fill('x\n');
  await page.locator('#text-b').fill('y\n');
  await noResult();
});

test('comparing while typing after Compare, the size limit, swap and clear', async ({ page }) => {
  await page.goto('./');
  await page.locator('#text-a').fill('one\ntwo\n');
  await page.locator('#text-b').fill('one\nthree\n');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
  // After it, Edit texts and typing update the result with no button press.
  await editTexts(page);
  await page.locator('#text-b').fill('one\nthree\nfour\n');
  await expect(page.locator('#summary')).toHaveText('2 added \u00b7 1 removed');
  await expect(page.locator('#results')).toBeVisible();
  await page.getByRole('button', { name: 'Swap sides' }).click();
  await expect(page.locator('#text-a')).toHaveValue('one\nthree\nfour\n');
  await expect((await showRow(page, 'three')).locator('.cell-left')).toContainText('three');
  // Large texts wait for the button.
  const big = 'line of text\n'.repeat(16000);
  await page.evaluate((v) => App.setText('a', v), big);
  await expect(page.locator('#status')).toHaveText('These texts are large, so the result updates when you press Compare.');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).toContainText('removed');
  // Clear returns to the start screen with no results.
  await editTexts(page);
  await page.getByRole('button', { name: 'Clear both' }).click();
  await expect(page.locator('#text-a')).toHaveValue('');
  await expect(page.locator('#text-b')).toHaveValue('');
  await expect(page.locator('#text-a')).toBeFocused();
  await expect(page.locator('#results')).toBeHidden();
  await expect(page.locator('#summary')).toHaveText('');
});

test('the approximate note', async ({ page }) => {
  // A tiny work budget, set on the comparison's options (in the worker and
  // on the page alike), runs out on small, very different texts at once:
  // the same fallback as for huge texts, whatever the machine's speed.
  await page.addInitScript(() => {
    let real;
    Object.defineProperty(window, 'Settings', {
      configurable: true,
      get: () => real,
      set: (v) => {
        const options = v.diffOptions;
        v.diffOptions = (s) => Object.assign(options(s), { workBudget: 500 });
        real = v;
      },
    });
  });
  await page.goto('./');
  const make = (tag) => Array.from({ length: 200 }, (_, i) => (i % 4 === 3 ? ['', '}', '{'][i % 3] : `${tag} ${i} ${(i * 7919) % 104729}`)).join('\n');
  await page.evaluate(([a, b]) => {
    App.setText('a', a);
    App.setText('b', b);
  }, [make('left'), make('right')]);
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.locator('#approx-note')).toHaveText('This comparison is approximate because the texts are very different.');
  await expect(page.locator('#approx-note')).toBeVisible();
  await expect(page.locator('#compared-in')).toContainText('approximate');
});
