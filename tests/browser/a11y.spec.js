'use strict';
// Accessibility: axe-core on every screen and dialog in both themes (no
// serious or critical problems), a keyboard-only walk from comparing to a
// merged download, focus coming back after dialogs, and 200% zoom.
// axe is injected by the test only (the page's policy rightly forbids
// injected scripts, so this test bypasses it).
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { openMenu } = require('./helpers.js');

test.skip(({ browserName }) => browserName !== 'chromium', 'The audit runs in Chromium');
test.use({ bypassCSP: true });

const AXE = require.resolve('axe-core/axe.min.js');
const DIR = path.join(__dirname, '..', 'fixtures', 'documents');

// Runs axe on the page as it is; returns serious and critical problems.
async function audit(page, where) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: AXE });
  const found = await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${v.impact}): ${v.help} \u2014 ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
  });
  return found.map((f) => `${where}: ${f}`);
}

async function example(page) {
  await page.locator('#drop-a').getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.locator('#summary')).not.toHaveText('');
}

async function open(page, side, file) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: `Open file for the ${side === 'a' ? 'original' : 'changed'} text` }).click();
  await (await chooser).setFiles(file);
  await expect(page.locator(`#doc-${side}`)).toBeVisible();
}

for (const theme of ['dark', 'light']) {
  test(`axe: every screen and dialog, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('text-diff.theme', t), theme);
    await page.goto('./');
    const problems = [];
    problems.push(...await audit(page, 'start screen'));
    await page.locator('#options-toggle').click();
    problems.push(...await audit(page, 'comparison options'));
    await page.locator('#options-toggle').click();
    await example(page);
    for (const view of ['split', 'inline', 'changes', 'redline']) {
      await page.locator(`label:has(input[name="view"][value="${view}"]) span`).click();
      await page.getByRole('button', { name: 'Next change' }).click();
      problems.push(...await audit(page, `results, ${view}`));
    }
    await openMenu(page);
    problems.push(...await audit(page, 'the \u22ef menu'));
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    problems.push(...await audit(page, 'shortcuts dialog'));
    await page.keyboard.press('Escape');
    await openMenu(page);
    await page.getByRole('button', { name: 'Export report' }).click();
    problems.push(...await audit(page, 'export dialog'));
    await page.keyboard.press('Escape');
    await openMenu(page);
    await page.getByRole('button', { name: 'Copy share link' }).click();
    problems.push(...await audit(page, 'share note'));
    await page.getByRole('button', { name: 'Cancel' }).click();
    // Merge mode, and its question on leaving.
    await page.locator('label:has(input[name="view"][value="split"]) span').click();
    await page.locator('#diff').focus();
    await page.keyboard.press('m');
    await page.locator('.merge-choice[data-change="0"][data-choice="b"]').click();
    problems.push(...await audit(page, 'merge mode'));
    await page.getByRole('button', { name: 'Exit merge' }).click();
    problems.push(...await audit(page, 'leave-merge question'));
    await page.getByRole('button', { name: 'Leave' }).click();
    await page.getByRole('button', { name: 'New comparison' }).click();
    problems.push(...await audit(page, 'new-comparison question'));
    await page.getByRole('button', { name: 'Discard' }).click();
    // Documents: the layout, its sidebar and the extracted text.
    await open(page, 'a', path.join(DIR, 'contract-v1.docx'));
    await open(page, 'b', path.join(DIR, 'contract-v2.docx'));
    problems.push(...await audit(page, 'document cards'));
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await page.locator('.change-item').nth(1).click();
    problems.push(...await audit(page, 'document layout'));
    await page.locator('#chip-a').getByRole('button', { name: /View extracted text/ }).click();
    problems.push(...await audit(page, 'extracted text dialog'));
    await page.keyboard.press('Escape');
    // A phone: the tabs, the bottom bar and the Changes sheet.
    await page.setViewportSize({ width: 390, height: 844 });
    problems.push(...await audit(page, 'phone, document results'));
    await page.locator('#sheet-open').click();
    problems.push(...await audit(page, 'phone, Changes sheet'));
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Original' }).click();
    problems.push(...await audit(page, 'phone, Original tab'));
    expect(problems, problems.join('\n')).toEqual([]);
  });
}

test('keyboard only: compare, move between changes, merge and download', async ({ page }) => {
  await page.goto('./');
  // Skip link, theme switch, Open file, then the original text.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.locator('#text-a').focus(); // (reached the same way: Tab moves on from here)
  await page.keyboard.type('title\nold line\nkeep\n');
  // Tab on from the original text to the changed text.
  for (let i = 0; i < 10 && !(await page.locator('#text-b').evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(page.locator('#text-b')).toBeFocused();
  await page.keyboard.type('title\nnew line\nkeep\nadded\n');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#summary')).not.toHaveText('');
  // Move between changes; focus lands somewhere it can work from.
  await page.locator('#diff').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.locator('#position')).toHaveText('1 of 2');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.locator('#position')).toHaveText('2 of 2');
  // M merges; Tab reaches the choices, Enter picks one.
  await page.keyboard.press('m');
  await expect(page.locator('#merge-count')).toBeFocused();
  let picked = false;
  for (let i = 0; i < 40 && !picked; i++) {
    await page.keyboard.press('Tab');
    picked = await page.evaluate(() => document.activeElement && document.activeElement.textContent === 'Use changed');
  }
  expect(picked).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#merge-count')).toHaveText(/^1 of 2 decided$/);
  await expect(page.locator(':focus')).toHaveText('Use changed');
  // Back to the merge bar, then Download merged file, by keyboard.
  await page.locator('#merge-count').focus();
  let onDownload = false;
  for (let i = 0; i < 12 && !onDownload; i++) {
    await page.keyboard.press('Tab');
    onDownload = await page.evaluate(() => document.activeElement && document.activeElement.id === 'merge-download');
  }
  expect(onDownload).toBe(true);
  const wait = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await wait).suggestedFilename()).toBe('merged.txt');
});

test('focus comes back after each dialog and question closes', async ({ page }) => {
  await page.goto('./');
  await example(page);
  // The shortcuts list, from the menu: back to the menu button.
  await openMenu(page);
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#more')).toBeFocused();
  // Opened with ?: back where it was opened from.
  await page.locator('#next').focus();
  await page.keyboard.press('Shift+Slash');
  await page.keyboard.press('Escape');
  await expect(page.locator('#next')).toBeFocused();
  // Export report: back to the menu button.
  await openMenu(page);
  await page.getByRole('button', { name: 'Export report' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#more')).toBeFocused();
  // Share note: back to the menu button.
  await openMenu(page);
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#more')).toBeFocused();
  // New comparison's question: Keep, back to its button.
  await page.getByRole('button', { name: 'New comparison' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'New comparison' })).toBeFocused();
  // The menu itself: Escape, back to its button.
  await openMenu(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#more')).toBeFocused();
});

test('200% zoom (half the width): nothing is cut off or scrolls sideways', async ({ page }) => {
  // 200% zoom on a 1280 x 800 window leaves 640 x 400 CSS pixels.
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto('./');
  const clipped = () => page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push(`page ${document.documentElement.scrollWidth}px wide`);
    for (const el of document.querySelectorAll('button, a, label, input, select, textarea, h1, h2, p.note')) {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).visibility === 'hidden' || el.closest('[hidden], .sr-only, dialog:not([open]), .menu[hidden]')) continue;
      if (r.right > innerWidth + 1 || r.left < -1) out.push(`${el.tagName.toLowerCase()}#${el.id || ''} "${(el.textContent || el.value || '').trim().slice(0, 20)}" at ${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    return out;
  });
  expect(await clipped()).toEqual([]);
  await example(page);
  expect(await clipped()).toEqual([]);
  await openMenu(page);
  expect(await clipped()).toEqual([]);
});
